import type { HubClient } from '../api/client';
import { HubError } from '../api/errors';
import {
	createPage,
	getPage,
	preflightPage,
	probePages,
	publishPage,
	saveDraft,
	withdrawPage,
	type PageDetail,
	type PagePreflight,
	type PagePublishResult,
} from '../api/pages';
import type { Transport } from '../api/transport';
import { uploadPrivateFile } from '../api/uploads';
import { MAX_MARKDOWN_BYTES, MAX_UPLOAD_BYTES } from '../constants';
import { convertNote } from '../convert';
import { contentTypeFor } from '../convert/media-types';
import type { AssetRef, ConvertInput, ConvertResult } from '../convert/types';
import type { MessageKey } from '../i18n';
import { assetCacheKey, type PluginData } from './state';

export interface PublishSummary {
	title: string;
	url: string | null;
	privateAssets: PagePreflight['privateAssets'];
	degradations: ConvertResult['degradations'];
}

export interface PublishUi {
	confirmPublish(s: PublishSummary): Promise<boolean>;
	/** The page was edited elsewhere since this device last saw it. */
	confirmOverwrite(): Promise<boolean>;
	/** Another note is bound to the same page. */
	chooseDuplicate(otherPath: string): Promise<'new' | 'update' | 'cancel'>;
	/** The page was deleted; publish as a new page? */
	confirmRecreate(): Promise<boolean>;
	progress(key: MessageKey, vars?: Record<string, string | number>): void;
}

export interface NoteAccess {
	path: string;
	read(): Promise<Omit<ConvertInput, 'nonce'>>;
	binding(): { pageId: string | null; url: string | null };
	setPageId(id: string): Promise<void>;
	setUrl(url: string | null): Promise<void>;
	/** Paths of the notes other than this one that are bound to `pageId`. */
	otherNotesWithPage(pageId: string): string[];
	readAsset(vaultPath: string): Promise<ArrayBuffer>;
	/** `TFile.stat.size`. */
	assetSize(vaultPath: string): number;
}

export interface PublishDeps {
	client: HubClient;
	transport: Transport;
	note: NoteAccess;
	ui: PublishUi;
	data: PluginData;
	saveData(): Promise<void>;
	newId(): string;
	sha256(bytes: ArrayBuffer): Promise<string>;
}

export type PublishOutcome = { kind: 'published'; url: string; cacheWindowSeconds: number } | { kind: 'cancelled' };

export class PublishError extends Error {
	constructor(
		readonly key: MessageKey,
		readonly vars?: Record<string, string | number>,
	) {
		super(key);
		this.name = 'PublishError';
	}
}

const CANCELLED: PublishOutcome = { kind: 'cancelled' };
const NETWORK_RETRIES = 2;
const CONFIRMATION_ROUNDS = 2;

interface PreparedAsset {
	asset: AssetRef;
	publicId: string;
	cacheKey: string;
}

/** State of one publish run. */
interface Run {
	deps: PublishDeps;
	id: string;
	converted: ConvertResult;
	prepared: PreparedAsset[];
	draftVersion: number;
	/** The remote draft version the user agreed to overwrite; a newer remote version asks again. */
	approvedRemoteVersion: number | null;
}

const hasCode = (error: unknown, ...codes: string[]): error is HubError =>
	error instanceof HubError && error.code !== null && codes.includes(error.code);

function detailsOf(error: HubError): Record<string, unknown> {
	return typeof error.details === 'object' && error.details !== null ? (error.details as Record<string, unknown>) : {};
}

/** Retries network failures with the same request (and key); never more than `NETWORK_RETRIES` times. */
async function withNetworkRetry<T>(send: () => Promise<T>): Promise<T> {
	for (let attempt = 0; ; attempt++) {
		try {
			return await send();
		} catch (error) {
			const retryable = error instanceof HubError && error.kind === 'network' && attempt < NETWORK_RETRIES;
			if (!retryable) throw error;
		}
	}
}

function extensionOf(fileName: string): string {
	const dot = fileName.lastIndexOf('.');
	return dot < 0 ? '' : fileName.slice(dot + 1);
}

async function prepareAsset(deps: PublishDeps, asset: AssetRef): Promise<PreparedAsset> {
	const bytes = await deps.note.readAsset(asset.vaultPath);
	const cacheKey = assetCacheKey(asset.vaultPath, await deps.sha256(bytes));
	let publicId = deps.data.assetCache[cacheKey];
	if (publicId === undefined) {
		publicId = await uploadPrivateFile(deps.client, deps.transport, {
			fileName: asset.fileName,
			bytes,
			contentType: contentTypeFor(extensionOf(asset.fileName)),
		});
		// Saved right away so a failure further on does not upload this file again.
		deps.data.assetCache[cacheKey] = publicId;
		await deps.saveData();
	}
	return { asset, publicId, cacheKey };
}

function convertOrFail(input: ConvertInput): ConvertResult {
	try {
		return convertNote(input);
	} catch {
		throw new PublishError('error.convertFailed');
	}
}

function checkLimits(deps: PublishDeps, converted: ConvertResult): void {
	if (new TextEncoder().encode(converted.markdown).byteLength > MAX_MARKDOWN_BYTES) {
		throw new PublishError('error.noteTooLarge');
	}
	for (const asset of converted.assets) {
		if (deps.note.assetSize(asset.vaultPath) > MAX_UPLOAD_BYTES) {
			throw new PublishError('error.fileTooLargeLocal', { name: asset.fileName });
		}
	}
}

/** Gives the note a fresh page id. `setPageId` must finish before the page is created. */
async function rebind(deps: PublishDeps, forgetPreviousUrl: boolean): Promise<string> {
	const id = deps.newId();
	if (forgetPreviousUrl) await deps.note.setUrl(null);
	await deps.note.setPageId(id);
	return id;
}

/** Resolves the page id for this note and makes sure the page exists; null when the user cancels. */
async function bindAndCreate(deps: PublishDeps): Promise<{ id: string; detail: PageDetail } | null> {
	const { note, ui } = deps;
	let id = note.binding().pageId;
	if (id === null) {
		id = await rebind(deps, false);
	} else {
		const others = note.otherNotesWithPage(id);
		if (others.length > 0) {
			const choice = await ui.chooseDuplicate(others[0] ?? '');
			if (choice === 'cancel') return null;
			if (choice === 'new') id = await rebind(deps, true);
		}
	}

	try {
		return { id, detail: await createPage(deps.client, id) };
	} catch (error) {
		if (!hasCode(error, 'DUPLICATE_ID')) throw error;
		if (!(await ui.confirmRecreate())) return null;
		const oldId = id;
		id = await rebind(deps, true);
		delete deps.data.pages[oldId];
		return { id, detail: await createPage(deps.client, id) };
	}
}

function attemptSave(run: Run): Promise<PageDetail> {
	return saveDraft(run.deps.client, run.id, {
		markdown: run.converted.markdown,
		title: run.converted.title,
		draftVersion: run.draftVersion,
		assets: run.prepared.map((p) => ({ path: p.asset.placeholder, publicId: p.publicId })),
	});
}

/** Uploads again every asset the server named; throws `error` when it names anything else. */
async function reuploadUnavailable(run: Run, error: HubError): Promise<void> {
	const paths = detailsOf(error).paths;
	if (!Array.isArray(paths) || paths.length === 0) throw error;
	const indexes = new Set<number>();
	for (const path of paths) {
		if (typeof path !== 'string') throw error;
		const index = run.prepared.findIndex((p) => p.asset.placeholder === path);
		if (index < 0) throw error;
		indexes.add(index);
	}
	for (const index of indexes) {
		const stale = run.prepared[index];
		if (!stale) continue;
		delete run.deps.data.assetCache[stale.cacheKey];
		run.prepared[index] = await prepareAsset(run.deps, stale.asset);
	}
}

/** Asks before overwriting `remoteVersion` unless the user already agreed to exactly that version. */
async function approveRemoteVersion(run: Run, remoteVersion: number): Promise<boolean> {
	if (run.approvedRemoteVersion === remoteVersion) return true;
	if (!(await run.deps.ui.confirmOverwrite())) return false;
	run.approvedRemoteVersion = remoteVersion;
	return true;
}

/** Saves the draft, recovering once from a version conflict or missing assets; null when the user cancels. */
async function saveDraftStep(run: Run): Promise<PageDetail | null> {
	const { deps } = run;
	deps.ui.progress('progress.saving');
	let saved: PageDetail;
	try {
		saved = await attemptSave(run);
	} catch (error) {
		if (hasCode(error, 'PAGE_ASSET_UNAVAILABLE')) {
			await reuploadUnavailable(run, error);
		} else if (hasCode(error, 'PAGE_DRAFT_CONFLICT')) {
			const serverVersion = detailsOf(error).draftVersion;
			if (typeof serverVersion !== 'number') throw error;
			if (!(await approveRemoteVersion(run, serverVersion))) return null;
			run.draftVersion = serverVersion;
		} else {
			throw error;
		}
		saved = await attemptSave(run);
	}
	run.draftVersion = saved.draftVersion;
	deps.data.pages[run.id] = { draftVersion: saved.draftVersion, publicationVersion: saved.publicationVersion };
	await deps.saveData();
	return saved;
}

export async function publishNote(deps: PublishDeps): Promise<PublishOutcome> {
	const { client, note, ui, data } = deps;

	await probePages(client);

	ui.progress('progress.converting');
	const input = await note.read();
	const nonce = deps.newId().replace(/-/g, '').slice(0, 16).toLowerCase();
	const converted = convertOrFail({ ...input, nonce });
	checkLimits(deps, converted);

	const bound = await bindAndCreate(deps);
	if (!bound) return CANCELLED;
	const { id, detail } = bound;

	const run: Run = { deps, id, converted, prepared: [], draftVersion: detail.draftVersion, approvedRemoteVersion: null };
	const recorded = data.pages[id];
	if (recorded && recorded.draftVersion !== detail.draftVersion) {
		if (!(await approveRemoteVersion(run, detail.draftVersion))) return CANCELLED;
	}

	for (const [index, asset] of converted.assets.entries()) {
		ui.progress('progress.uploading', { current: index + 1, total: converted.assets.length });
		run.prepared.push(await prepareAsset(deps, asset));
	}

	// Every round saves again, preflights again and asks again: a confirmation is only valid for what the user saw.
	for (let round = 0; ; round++) {
		const saved = await saveDraftStep(run);
		if (!saved) return CANCELLED;
		const preflight = await preflightPage(client, id);
		if (preflight.draftVersion !== saved.draftVersion) {
			// The page was edited elsewhere between the save and the preflight: what the dialog would
			// describe is not what this device saved, and publishing would make that other draft public.
			if (round >= CONFIRMATION_ROUNDS) {
				throw new HubError('http', 409, 'PAGE_DRAFT_CONFLICT', 'Draft changed on the server', { draftVersion: preflight.draftVersion });
			}
			if (!(await approveRemoteVersion(run, preflight.draftVersion))) return CANCELLED;
			run.draftVersion = preflight.draftVersion;
			continue;
		}
		const summary: PublishSummary = {
			title: converted.title,
			// The page's own address; the note's `picgo-url` can belong to the other environment.
			url: saved.publicUrl,
			privateAssets: preflight.privateAssets,
			degradations: converted.degradations,
		};
		if (!(await ui.confirmPublish(summary))) return CANCELLED;

		ui.progress('progress.publishing');
		const key = deps.newId();
		let result: PagePublishResult;
		try {
			result = await withNetworkRetry(() =>
				publishPage(client, id, {
					key,
					publicationVersion: preflight.publicationVersion,
					draftVersion: preflight.draftVersion,
					confirmation: preflight.confirmation,
				}),
			);
		} catch (error) {
			if (hasCode(error, 'PAGE_CONFIRMATION_REQUIRED', 'PAGE_PUBLICATION_CONFLICT') && round < CONFIRMATION_ROUNDS) continue;
			throw error;
		}

		data.pages[id] = { draftVersion: preflight.draftVersion, publicationVersion: result.publicationVersion };
		await deps.saveData();
		if (result.publicUrl === null) throw new PublishError('error.noPublicUrl');
		await note.setUrl(result.publicUrl);
		return { kind: 'published', url: result.publicUrl, cacheWindowSeconds: result.cacheWindowSeconds ?? 0 };
	}
}

export async function withdrawNote(
	deps: Pick<PublishDeps, 'client' | 'note' | 'data' | 'saveData' | 'newId'>,
): Promise<'withdrawn' | 'not-published'> {
	const { client, note, data } = deps;
	const id = note.binding().pageId;
	if (id === null) return 'not-published';

	const loadOnline = async (): Promise<PageDetail | null> => {
		try {
			const page = await getPage(client, id);
			return page.online ? page : null;
		} catch (error) {
			if (error instanceof HubError && error.status === 404) return null;
			throw error;
		}
	};
	const withdraw = (page: PageDetail): Promise<PagePublishResult> => {
		const key = deps.newId();
		return withNetworkRetry(() => withdrawPage(client, id, { key, publicationVersion: page.publicationVersion }));
	};

	let page = await loadOnline();
	if (!page) return 'not-published';
	let result: PagePublishResult;
	try {
		result = await withdraw(page);
	} catch (error) {
		if (!hasCode(error, 'PAGE_PUBLICATION_CONFLICT')) throw error;
		page = await loadOnline();
		if (!page) return 'not-published';
		result = await withdraw(page);
	}

	const recorded = data.pages[id];
	if (recorded) {
		recorded.publicationVersion = result.publicationVersion;
		await deps.saveData();
	}
	return 'withdrawn';
}

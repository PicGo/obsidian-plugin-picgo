import type { HubClient } from '../api/client';
import { HubError } from '../api/errors';
import {
	createPage,
	getPage,
	probePages,
	publishPage,
	saveDraft,
	withdrawPage,
	type PageDetail,
	type PagePublishResult,
} from '../api/pages';
import type { Transport } from '../api/transport';
import { uploadPublicFile } from '../api/uploads';
import { validHttps, type UploadFile } from '../api/local';
import { localWithdraw, publishLocal, type LocalPages } from './local-pages';
import { MAX_MARKDOWN_BYTES, MAX_UPLOAD_BYTES } from '../constants';
import { convertNote } from '../convert';
import { contentTypeFor } from '../convert/media-types';
import { findPlaceholders, replacePlaceholders } from '../convert/placeholders';
import type { AssetRef, ConvertInput, ConvertResult } from '../convert/types';
import type { MessageKey } from '../i18n';
import { assetCacheKey, type PluginData } from './state';

export interface PublishSummary {
	routeLabel?: string;
	title: string;
	url: string | null;
	uploads: { vaultPath: string; fileName: string; size: number }[];
	degradations: ConvertResult['degradations'];
	unpublishedNotes: string[];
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
	local?: LocalPages;
	routeLabel?: string;
	cachePrefix?: string;
	upload?: (file: UploadFile) => Promise<string>;
	guard?(): void;
	client: HubClient;
	transport: Transport;
	note: NoteAccess;
	ui: PublishUi;
	data: PluginData;
	saveData(): Promise<void>;
	newId(): string;
	nonce(): string;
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
const PUBLICATION_CONFLICT_RETRIES = 2;

interface PendingUpload {
	asset: AssetRef;
	size: number;
	sha256: string;
}

/** State of one publish run. */
interface Run {
	deps: PublishDeps;
	id: string;
	title: string;
	markdown: string;
	draftVersion: number;
	/** The remote draft version the user agreed to overwrite; a newer remote version asks again. */
	approvedRemoteVersion: number | null;
}

const hasCode = (error: unknown, code: string): error is HubError => error instanceof HubError && error.code === code;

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

async function prepareUploads(deps: PublishDeps, assets: AssetRef[]) {
	const uploads: PendingUpload[] = [];
	const urls = new Map<string, string>();
	for (const asset of assets) {
		const bytes = await deps.note.readAsset(asset.vaultPath);
		checkAssetSize(asset, bytes.byteLength);
		const sha256 = await deps.sha256(bytes);
		const value = deps.data.assetCache[(deps.cachePrefix ?? '') + assetCacheKey(asset.vaultPath, sha256)];
		const cached = validHttps(value) ? value : undefined;
		if (cached === undefined) uploads.push({ asset, size: bytes.byteLength, sha256 });
		else urls.set(asset.placeholder, cached);
	}
	return { uploads, urls };
}

async function uploadPending(deps: PublishDeps, pending: PendingUpload): Promise<string> {
	const { asset, sha256 } = pending;
	// Keep only metadata across the dialog so multiple large files are not held in memory on mobile.
	const bytes = await deps.note.readAsset(asset.vaultPath);
	if (await deps.sha256(bytes) !== sha256) throw new PublishError('error.convertFailed');
	const upload = deps.upload ?? ((file: UploadFile) => uploadPublicFile(deps.client, deps.transport, file));
	const url = await upload({
		fileName: asset.fileName,
		bytes,
		contentType: contentTypeFor(extensionOf(asset.fileName)),
	});
	// Save right away so a failure further on does not upload this file again.
	deps.guard?.();
	deps.data.assetCache[(deps.cachePrefix ?? '') + assetCacheKey(asset.vaultPath, sha256)] = url;
	await deps.saveData();
	return url;
}

function convertOrFail(input: ConvertInput): ConvertResult {
	try {
		return convertNote(input);
	} catch {
		throw new PublishError('error.convertFailed');
	}
}

function checkAssetSize(asset: AssetRef, size: number): void {
	if (size > MAX_UPLOAD_BYTES) {
		throw new PublishError('error.fileTooLargeLocal', { name: asset.fileName });
	}
}

function checkLimits(deps: PublishDeps, converted: ConvertResult): void {
	if (new TextEncoder().encode(converted.markdown).byteLength > MAX_MARKDOWN_BYTES) {
		throw new PublishError('error.noteTooLarge');
	}
	for (const asset of converted.assets) {
		checkAssetSize(asset, deps.note.assetSize(asset.vaultPath));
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

async function boundPageUrl(deps: PublishDeps): Promise<string | null> {
	const id = deps.note.binding().pageId;
	if (id === null) return null;
	try {
		return (await getPage(deps.client, id)).publicUrl;
	} catch (error) {
		if (error instanceof HubError && error.status === 404) return null;
		throw error;
	}
}

function attemptSave(run: Run): Promise<PageDetail> {
	return saveDraft(run.deps.client, run.id, {
		markdown: run.markdown,
		title: run.title,
		draftVersion: run.draftVersion,
	});
}

/** Asks before overwriting `remoteVersion` unless the user already agreed to exactly that version. */
async function approveRemoteVersion(run: Run, remoteVersion: number): Promise<boolean> {
	if (run.approvedRemoteVersion === remoteVersion) return true;
	if (!(await run.deps.ui.confirmOverwrite())) return false;
	run.approvedRemoteVersion = remoteVersion;
	return true;
}

/** Saves the draft, recovering once from a version conflict; null when the user cancels. */
async function saveDraftStep(run: Run): Promise<PageDetail | null> {
	const { deps } = run;
	deps.ui.progress('progress.saving');
	let saved: PageDetail;
	try {
		saved = await attemptSave(run);
	} catch (error) {
		if (!hasCode(error, 'PAGE_DRAFT_CONFLICT')) throw error;
		const serverVersion = detailsOf(error).draftVersion;
		if (typeof serverVersion !== 'number') throw error;
		if (!(await approveRemoteVersion(run, serverVersion))) return null;
		run.draftVersion = serverVersion;
		saved = await attemptSave(run);
	}
	run.draftVersion = saved.draftVersion;
	deps.data.pages[run.id] = { draftVersion: saved.draftVersion, publicationVersion: saved.publicationVersion };
	await deps.saveData();
	return saved;
}

export async function publishNote(deps: PublishDeps): Promise<PublishOutcome> {
	const { client, note, ui, data } = deps;

	const initial = note.binding().pageId;
	if (!deps.local) await probePages(client);

	ui.progress('progress.converting');
	const input = await note.read();
	const nonce = deps.nonce();
	const converted = convertOrFail({ ...input, nonce });
	checkLimits(deps, converted);

	const { uploads, urls } = await prepareUploads(deps, converted.assets);
	const summary: PublishSummary = {
		title: converted.title,
		url: deps.local ? deps.local.page?.publicUrl ?? null : await boundPageUrl(deps),
		...(deps.routeLabel ? { routeLabel: deps.routeLabel } : {}),
		uploads: uploads.map(({ asset, size }) => ({ vaultPath: asset.vaultPath, fileName: asset.fileName, size })),
		degradations: converted.degradations,
		unpublishedNotes: converted.unpublishedNotes,
	};
	if (!(await ui.confirmPublish(summary))) return CANCELLED;
	deps.guard?.();
	if (initial !== note.binding().pageId) throw new PublishError('error.convertFailed');

	const render = async () => {
		for (const [index, upload] of uploads.entries()) {
			ui.progress('progress.uploading', { current: index + 1, total: uploads.length });
			urls.set(upload.asset.placeholder, await uploadPending(deps, upload));
		}
		const markdown = replacePlaceholders(converted.markdown, urls);
		if (findPlaceholders(markdown, nonce).length > 0) throw new PublishError('error.convertFailed');
		if (new TextEncoder().encode(markdown).byteLength > MAX_MARKDOWN_BYTES) throw new PublishError('error.noteTooLarge');
		return markdown;
	};
	if (deps.local) return publishLocal(deps.local, deps, converted.title, render);

	const bound = await bindAndCreate(deps);
	if (!bound) return CANCELLED;
	const { id, detail } = bound;

	const run: Run = {
		deps, id, title: converted.title, markdown: converted.markdown,
		draftVersion: detail.draftVersion, approvedRemoteVersion: null,
	};
	const recorded = data.pages[id];
	if (recorded && recorded.draftVersion !== detail.draftVersion) {
		if (!(await approveRemoteVersion(run, detail.draftVersion))) return CANCELLED;
	}

	run.markdown = await render();

	for (let round = 0; ; round++) {
		const saved = await saveDraftStep(run);
		if (!saved) return CANCELLED;
		ui.progress('progress.publishing');
		const key = deps.newId();
		let result: PagePublishResult;
		try {
			result = await withNetworkRetry(() =>
				publishPage(client, id, {
					key,
					publicationVersion: saved.publicationVersion,
					draftVersion: saved.draftVersion,
				}),
			);
		} catch (error) {
			if (hasCode(error, 'PAGE_PUBLICATION_CONFLICT') && round < PUBLICATION_CONFLICT_RETRIES) continue;
			throw error;
		}

		data.pages[id] = { draftVersion: saved.draftVersion, publicationVersion: result.publicationVersion };
		await deps.saveData();
		if (result.publicUrl === null) throw new PublishError('error.noPublicUrl');
		await note.setUrl(result.publicUrl);
		return { kind: 'published', url: result.publicUrl, cacheWindowSeconds: result.cacheWindowSeconds ?? 0 };
	}
}

export async function withdrawNote(
	deps: Pick<PublishDeps, 'client' | 'note' | 'data' | 'saveData' | 'newId' | 'local'>,
): Promise<'withdrawn' | 'not-published'> {
	const { client, note, data } = deps;
	const id = note.binding().pageId;
	if (id === null) return 'not-published';
	if (deps.local) {
		const page = await localWithdraw(deps.local, id);
		if (!page) return 'not-published';
		if (data.pages[id]) data.pages[id].publicationVersion = page.publicationVersion;
		await deps.saveData();
		return 'withdrawn';
	}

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

import { vi } from 'vitest';
import { HubClient } from '../src/api/client';
import type { HttpRequest, HttpResponse, Transport } from '../src/api/transport';
import type { ConvertInput } from '../src/convert/types';
import type { MessageKey } from '../src/i18n';
import type { NoteAccess, PublishDeps, PublishSummary, PublishUi } from '../src/publish/flow';
import { DEFAULT_DATA, type PluginData } from '../src/publish/state';

export const API = 'https://api.picgo.app';
export const NETWORK_ERROR = 'network-error';

export type Scripted = HttpResponse | typeof NETWORK_ERROR | ((request: HttpRequest) => HttpResponse);

export function ok(data: unknown): HttpResponse {
	const body = { success: true, data };
	return { status: 200, text: JSON.stringify(body), json: body };
}

export function fail(status: number, code: string, details?: unknown, message = code): HttpResponse {
	const body = { success: false, code, message, details };
	return { status, text: JSON.stringify(body), json: body };
}

export function jsonBody(request: HttpRequest): Record<string, unknown> {
	if (typeof request.body !== 'string') throw new Error('expected a string body');
	return JSON.parse(request.body) as Record<string, unknown>;
}

/** `/api/pages/<id>/draft` is routed as `/api/pages/:id/draft`. */
function routeOf(request: HttpRequest): string {
	const path = request.url.startsWith(API) ? request.url.slice(API.length) : request.url;
	return `${request.method} ${path.replace(/^\/api\/pages\/[^/?]+/, '/api/pages/:id')}`;
}

export function pageDetail(id: string, draftVersion = 1, extra: Record<string, unknown> = {}) {
	return { id, draftVersion, publicationVersion: 0, online: false, publicUrl: null, draftUrl: `https://cloud.picgo.app/d/${id}`, ...extra };
}

/** Default replies, exported so a script can put a failure in front of them. */
export const createdOk = (r: HttpRequest): HttpResponse => ok(pageDetail(String(jsonBody(r).id)));
export const draftOk = (r: HttpRequest): HttpResponse => ok(pageDetail('x', Number(jsonBody(r).draftVersion) + 1));

/**
 * A scripted Hub. A route's script is a list of responses consumed in order; the last one repeats.
 * Unscripted routes use happy-path defaults. Every request is appended to `events` as `http <route>`.
 */
export function makeHub(events: string[], scripts: Record<string, Scripted[]> = {}) {
	const sent: { route: string; request: HttpRequest }[] = [];
	let uploads = 0;
	// Version of the last draft the fake saved; the default preflight describes that draft.
	let savedVersion = 1;
	const defaults: Record<string, Scripted[]> = {
		'GET /api/pages?limit=1': [ok({ items: [], total: 0 })],
		'POST /api/pages': [createdOk],
		'PUT /api/pages/:id/draft': [draftOk],
		'POST /api/pages/:id/preflight': [() => ok({ draftVersion: savedVersion, publicationVersion: 0, confirmation: null, privateAssets: [] })],
		'POST /api/pages/:id/publish': [ok({ id: 'x', online: true, publicUrl: 'https://p.example/x', publicationVersion: 1, cacheWindowSeconds: 60 })],
		'POST /api/pages/:id/withdraw': [ok({ id: 'x', online: false, publicUrl: null, publicationVersion: 2 })],
		'GET /api/pages/:id': [ok(pageDetail('x', 2, { online: true, publicationVersion: 1 }))],
		'POST /api/upload/private/presign': [
			() => {
				uploads += 1;
				return ok({ objectKey: `k${uploads}`, publicId: `pub${uploads}`, uploadUrl: 'https://r2.example/put', method: 'PUT', headers: {} });
			},
		],
		'POST /api/upload/private/complete': [ok({ publicId: 'x', visibility: 'private', previewUrl: 'u' })],
		'PUT /put': [{ status: 200, text: '', json: null }],
	};
	const queues = new Map<string, Scripted[]>(Object.entries({ ...defaults, ...scripts }).map(([k, v]) => [k, [...v]]));

	const transport: Transport = (request) => {
		const route = request.url.startsWith('https://r2.example') ? 'PUT /put' : routeOf(request);
		sent.push({ route, request });
		events.push(`http ${route}`);
		const queue = queues.get(route);
		if (!queue || queue.length === 0) throw new Error(`unscripted route: ${route}`);
		const next = queue.length > 1 ? (queue.shift() as Scripted) : (queue[0] as Scripted);
		if (next === NETWORK_ERROR) return Promise.reject(new Error('offline'));
		const response = typeof next === 'function' ? next(request) : next;
		if (route === 'PUT /api/pages/:id/draft' && response.status === 200) {
			const saved = (response.json as { data?: { draftVersion?: unknown } } | null)?.data?.draftVersion;
			if (typeof saved === 'number') savedVersion = saved;
		}
		return Promise.resolve(response);
	};
	const client = new HubClient({
		apiOrigin: API,
		clientVersion: '0.1.0',
		transport,
		getToken: () => 'tok',
		onUnauthorized: () => undefined,
	});
	return {
		client,
		transport,
		sent,
		requests: (route: string) => sent.filter((s) => s.route === route).map((s) => s.request),
		count: (route: string) => sent.filter((s) => s.route === route).length,
	};
}

export interface FakeNoteOptions {
	text?: string;
	pageId?: string | null;
	url?: string | null;
	others?: string[];
	/** vaultPath → size in bytes (and content, when read). */
	files?: Record<string, number>;
}

export function makeNote(events: string[], options: FakeNoteOptions = {}) {
	const files = options.files ?? { 'a.png': 3 };
	const state = { pageId: options.pageId ?? null, url: options.url ?? null };
	const note = {
		path: 'n.md',
		read: vi.fn((): Promise<Omit<ConvertInput, 'nonce'>> => {
			const resolver: ConvertInput['resolver'] = {
				file: (linkpath) =>
					linkpath in files
						? { vaultPath: linkpath, name: linkpath, extension: linkpath.slice(linkpath.lastIndexOf('.') + 1).toLowerCase() }
						: null,
				note: () => null,
			};
			return Promise.resolve({ text: options.text ?? '# T\n![[a.png]]\n', fileBasename: 'n', properties: {}, resolver });
		}),
		binding: () => ({ pageId: state.pageId, url: state.url }),
		setPageId: vi.fn((id: string) => {
			events.push(`setPageId ${id}`);
			state.pageId = id;
			return Promise.resolve();
		}),
		setUrl: vi.fn((url: string | null) => {
			events.push(`setUrl ${String(url)}`);
			state.url = url;
			return Promise.resolve();
		}),
		otherNotesWithPage: vi.fn(() => options.others ?? []),
		readAsset: vi.fn((vaultPath: string) => Promise.resolve(new Uint8Array(files[vaultPath] ?? 0).buffer)),
		assetSize: vi.fn((vaultPath: string) => files[vaultPath] ?? 0),
	} satisfies NoteAccess;
	return { note, state };
}

export function makeUi() {
	return {
		confirmPublish: vi.fn((_summary: PublishSummary): Promise<boolean> => Promise.resolve(true)),
		confirmOverwrite: vi.fn((): Promise<boolean> => Promise.resolve(true)),
		chooseDuplicate: vi.fn((_otherPath: string): Promise<'new' | 'update' | 'cancel'> => Promise.resolve('update')),
		confirmRecreate: vi.fn((): Promise<boolean> => Promise.resolve(true)),
		progress: vi.fn((_key: MessageKey, _vars?: Record<string, string | number>): void => undefined),
	} satisfies PublishUi;
}

export interface Harness {
	deps: PublishDeps;
	events: string[];
	hub: ReturnType<typeof makeHub>;
	note: ReturnType<typeof makeNote>['note'];
	noteState: ReturnType<typeof makeNote>['state'];
	ui: ReturnType<typeof makeUi>;
	data: PluginData;
	saveData: ReturnType<typeof vi.fn>;
	/** Ids handed out by `newId`, in order. */
	ids: string[];
}

export function testId(index: number): string {
	return `${index.toString(16).padStart(8, '0')}-ABCD-4000-8000-000000000000`;
}

export function makeHarness(options: { scripts?: Record<string, Scripted[]>; note?: FakeNoteOptions; data?: Partial<PluginData>; } = {}): Harness {
	const events: string[] = [];
	const hub = makeHub(events, options.scripts);
	const { note, state: noteState } = makeNote(events, options.note);
	const ui = makeUi();
	const data: PluginData = { ...DEFAULT_DATA, assetCache: {}, pages: {}, ...options.data };
	const saveData = vi.fn(() => Promise.resolve());
	let counter = 0;
	const ids: string[] = [];
	const deps: PublishDeps = {
		client: hub.client,
		transport: hub.transport,
		note,
		ui,
		data,
		saveData,
		newId: () => {
			const id = testId(++counter);
			ids.push(id);
			return id;
		},
		sha256: (bytes: ArrayBuffer) => Promise.resolve(`h${bytes.byteLength}`),
	};
	return { deps, events, hub, note, noteState, ui, data, saveData, ids };
}

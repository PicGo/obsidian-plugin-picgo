import { HubError } from './errors';
import type { HttpRequest, Transport } from './transport';
import type { PageDetail } from './pages';
import type { UploadMode, UploadRoute } from '../upload-mode';

export type UploadFile = { fileName: string; contentType: string | null; bytes: ArrayBuffer };
/**
 * `local` is the PicGo app's server on this computer, `remote` a PicGo server on another one, `core` the PicGo-Core
 * command line. Pages are only ever `local` or `cloud`.
 */
export type Route = 'local' | 'remote' | 'cloud' | 'core' | null;
export interface Routes {
	upload: Route;
	pages: Route;
	page?: PageDetail;
	reason?: 'secret' | 'login' | 'version' | 'account' | 'offline' | 'signin' | 'noServer';
}

export function validHttps(value: unknown): value is string {
	if (typeof value !== 'string' || !/^https:\/\//i.test(value) || /[\s<>\\]/.test(value)) return false;
	try {
		const url = new URL(value);
		return !url.username && !url.password;
	} catch {
		return false;
	}
}

export function pageInfo(value: unknown): PageDetail {
	const page = value as PageDetail;
	if (
		!page ||
		typeof page.id !== 'string' ||
		!page.id ||
		typeof page.online !== 'boolean' ||
		!Number.isSafeInteger(page.draftVersion) ||
		!Number.isSafeInteger(page.publicationVersion) ||
		(page.publicUrl !== null && !validHttps(page.publicUrl))
	)
		throw new Error('Invalid page');
	return page;
}

export class LocalServer {
	readonly origin: string;
	readonly port: number;
	constructor(
		readonly route: UploadRoute,
		private readonly secret: string,
		private readonly send: Transport,
	) {
		if (!Number.isInteger(route.port) || route.port < 1 || route.port > 65535) throw new Error('Invalid port');
		this.port = route.port;
		this.origin = route.origin;
	}

	private async request(path: string, input: Pick<HttpRequest, 'method' | 'body' | 'contentType'>) {
		// A remote server only ever receives uploads: no heartbeat, no probe and no page request.
		if (this.route.remote && path !== this.route.path) throw new Error('Not an upload request');
		const headers: Record<string, string> = {};
		if (this.secret && path !== '/heartbeat') headers['X-PicGo-Secret'] = this.secret;
		const { status, json } = await this.send({ ...input, url: this.origin + path, headers });
		const response = json as { success?: boolean; result?: unknown; code?: unknown; items?: unknown } | null;
		if (status !== 200 || response?.success !== true) {
			const code = typeof response?.code === 'string' ? response.code : null;
			throw new HubError('http', status, code, 'Local request failed');
		}
		return response;
	}

	async alive(): Promise<boolean> {
		try {
			return (await this.request('/heartbeat', { method: 'POST' })).result === 'alive';
		} catch {
			return false;
		}
	}

	async upload(file: UploadFile): Promise<string> {
		const form = new FormData();
		const name = file.fileName.replace(/[\\/\r\n"]/g, '-');
		form.append('files', new Blob([file.bytes], { type: file.contentType ?? 'application/octet-stream' }), name);
		const payload = new Response(form);
		const { result, items } = await this.request(this.route.path, {
			method: 'POST',
			contentType: payload.headers.get('content-type')!,
			body: await payload.arrayBuffer(),
		});
		if (
			!Array.isArray(result) ||
			result.length !== 1 ||
			!validHttps(result[0]) ||
			(items !== undefined &&
				(!Array.isArray(items) ||
					items.length !== 1 ||
					(items[0] as { imgUrl?: unknown } | null)?.imgUrl !== result[0]))
		) {
			throw new Error('Invalid upload URL');
		}
		return result[0];
	}

	async pageRequest(path: string, data?: Record<string, unknown>): Promise<Record<string, unknown>> {
		const { result } = await this.request(
			`/page/${path}`,
			data
				? {
						method: 'POST',
						contentType: 'application/json',
						body: JSON.stringify(data),
					}
				: { method: 'GET' },
		);
		if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Invalid result');
		return result as Record<string, unknown>;
	}

	// GET never invokes the POST-only clipboard route. Core authenticates before routing,
	// so 404 is normal, whereas 401 means no file bytes should be sent to this server.
	async uploadBlocked(): Promise<boolean> {
		try {
			await this.request(this.route.path, { method: 'GET' });
		} catch (error) {
			if (error instanceof HubError) return error.status === 401 || error.status === 403;
			return true;
		}
		return false;
	}
	async findPage(id: string | null): Promise<PageDetail | undefined> {
		for (let offset = 0; offset < 10000; ) {
			const result = await this.pageRequest(id ? `list?limit=100&offset=${offset}` : 'list?limit=1');
			if (!Array.isArray(result.items) || typeof result.hasMore !== 'boolean')
				throw new Error('Invalid page list');
			if (!id) return;
			const match: unknown = result.items.find((item: { id?: unknown } | null) => item?.id === id);
			if (match) return pageInfo(match);
			if (!result.hasMore || !result.items.length) break;
			offset += result.items.length;
		}
		return undefined;
	}
}

/**
 * Chooses the upload and Pages routes before anything is written. An omitted id requests uploads only.
 *
 * - `cloud`: both go through this plugin's PicGo Cloud account.
 * - `core`: images go through PicGo-Core; pages through this plugin's account.
 * - `app` with a remote server: images go to that server, pages through this plugin's account.
 * - `app`: images go through the PicGo app's upload route. Pages go through the app when it is signed in to PicGo
 *   Cloud, else through this plugin's account. When the app cannot be used at all, a page and its files can still
 *   go to PicGo Cloud with this plugin's account; a plain image upload is refused instead of changing image host.
 */
export async function selectRoutes(
	mode: UploadMode,
	server: LocalServer | null,
	signedIn: boolean,
	id?: string | null,
): Promise<Routes> {
	const fallback = signedIn ? 'cloud' : null;
	const signin = signedIn ? {} : { reason: 'signin' as const };
	if (mode === 'core') return { upload: 'core', pages: fallback, ...(id === undefined ? {} : signin) };
	if (mode === 'cloud') return { upload: fallback, pages: fallback, ...signin };
	// The PicGo app mode without a usable server: a remote address that was never entered, or a mobile device.
	if (!server) return { upload: null, pages: id === undefined ? null : fallback, reason: 'noServer' };
	// Never probe a remote server: it gets nothing but the files to upload. Pages go through this plugin's account.
	if (server.route.remote) return { upload: 'remote', pages: fallback, ...(id === undefined ? {} : signin) };
	const remote = (reason: 'offline' | 'secret'): Routes =>
		id === undefined ? { upload: null, pages: null, reason } : { upload: fallback, pages: fallback, reason };
	if (!(await server.alive())) return remote('offline');
	if (id === undefined) return (await server.uploadBlocked()) ? remote('secret') : { upload: 'local', pages: null };
	try {
		const page = await server.findPage(id);
		if (id && !page) return { upload: 'local', pages: fallback, reason: 'account' };
		return { upload: 'local', pages: 'local', page };
	} catch (error) {
		const login = error instanceof HubError && error.code === 'PAGE_LOGIN_REQUIRED';
		if (!login && error instanceof HubError && error.status === 401) return remote('secret');
		return { upload: 'local', pages: fallback, reason: login ? 'login' : 'version' };
	}
}

export type AppCheck = { connected: false; reason: 'offline' | 'secret' } | { connected: true; routes: Routes };

/**
 * The «Check connection» of the PicGo app mode. It reports the PicGo app only: when the app is not reachable or
 * refuses the secret, the result says so instead of showing the PicGo Cloud routes a publish could fall back to.
 * When connected, uploads go to the app and the pages route is what a new page would use.
 */
export async function checkApp(server: LocalServer | null, signedIn: boolean): Promise<AppCheck> {
	const uploads = await selectRoutes('app', server, signedIn);
	if (uploads.upload !== 'local') return { connected: false, reason: uploads.reason === 'secret' ? 'secret' : 'offline' };
	const pages = await selectRoutes('app', server, signedIn, null);
	if (pages.upload !== 'local') return { connected: false, reason: pages.reason === 'secret' ? 'secret' : 'offline' };
	return { connected: true, routes: pages };
}

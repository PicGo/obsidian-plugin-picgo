import { HubError } from './errors';
import type { HttpRequest, Transport } from './transport';
import type { PageDetail } from './pages';

export type UploadFile = { fileName: string; contentType: string | null; bytes: ArrayBuffer };
export type Route = 'local' | 'cloud' | null;
export interface Routes {
	upload: Route;
	pages: Route;
	page?: PageDetail;
	reason?: 'secret' | 'login' | 'version' | 'account' | 'offline';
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
	constructor(
		readonly port: number,
		private readonly secret: string,
		private readonly send: Transport,
	) {
		if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid port');
		this.origin = `http://127.0.0.1:${port}`;
	}

	private async request(path: string, input: Pick<HttpRequest, 'method' | 'body' | 'contentType'>) {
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
		const { result, items } = await this.request('/upload', {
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
			await this.request('/upload', { method: 'GET' });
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

/** An omitted id requests uploads only. A Pages login error doesn't disable a third-party uploader. */
export async function selectRoutes(server: LocalServer | null, signedIn: boolean, id?: string | null): Promise<Routes> {
	const fallback = signedIn ? 'cloud' : null;
	const remote: Routes = { upload: fallback, pages: fallback };
	if (!server || !(await server.alive())) return { ...remote, reason: 'offline' };
	if (id === undefined)
		return (await server.uploadBlocked()) ? { ...remote, reason: 'secret' } : { upload: 'local', pages: null };
	try {
		const page = await server.findPage(id);
		if (id && !page) return { upload: 'local', pages: fallback, reason: 'account' };
		return { upload: 'local', pages: 'local', page };
	} catch (error) {
		const login = error instanceof HubError && error.code === 'PAGE_LOGIN_REQUIRED';
		if (!login && error instanceof HubError && error.status === 401) return { ...remote, reason: 'secret' };
		return { upload: 'local', pages: fallback, reason: login ? 'login' : 'version' };
	}
}

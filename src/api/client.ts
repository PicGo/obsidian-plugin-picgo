import { HubError } from './errors';
import type { HttpRequest, HttpResponse, Transport } from './transport';

export interface HubClientOptions {
	apiOrigin: string;
	clientVersion: string;
	transport: Transport;
	getToken(): string | null;
	/** Called once for every 401 on an authenticated request. */
	onUnauthorized(): void;
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function toHubError(response: HttpResponse, fallbackMessage: string): HubError {
	const body = asRecord(response.json);
	const code = typeof body?.code === 'string' ? body.code : null;
	const message =
		typeof body?.message === 'string' && body.message !== ''
			? body.message
			: response.text.trim() || fallbackMessage;
	return new HubError('http', response.status, code, message, body?.details);
}

export class HubClient {
	constructor(private readonly options: HubClientOptions) {}

	/** Origin of the API, e.g. `https://api.picgo.app` (no trailing slash). */
	get apiOrigin(): string {
		return this.options.apiOrigin;
	}

	/** Resolves with the whole parsed JSON body; throws `HubError` for network and HTTP/API failures. */
	async request<T>(method: HttpRequest['method'], path: string, body?: unknown, opts?: { auth?: boolean }): Promise<T> {
		const auth = opts?.auth ?? true;
		const headers: Record<string, string> = { 'X-PicGo-Client': `obsidian/${this.options.clientVersion}` };
		if (auth) {
			const token = this.options.getToken();
			if (token) headers.Authorization = `Bearer ${token}`;
		}
		const request: HttpRequest = { url: this.options.apiOrigin + path, method, headers };
		if (body !== undefined) {
			request.body = JSON.stringify(body);
			request.contentType = 'application/json';
		}

		let response: HttpResponse;
		try {
			response = await this.options.transport(request);
		} catch (error) {
			throw new HubError('network', 0, null, error instanceof Error ? error.message : String(error));
		}

		if (response.status === 401 && auth) {
			try {
				this.options.onUnauthorized();
			} catch {
				// The 401 itself is what the caller has to see.
			}
		}

		const ok = response.status >= 200 && response.status < 300;
		if (!ok) throw toHubError(response, `HTTP ${response.status}`);
		if (response.json === null) throw toHubError(response, 'Invalid response from server');
		if (asRecord(response.json)?.success === false) throw toHubError(response, `HTTP ${response.status}`);
		return response.json as T;
	}
}

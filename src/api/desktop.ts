import type { IncomingMessage } from 'http';
import type { Transport } from './transport';

export async function readLimited(stream: IncomingMessage, limit: number): Promise<ArrayBuffer> {
	const chunks: Uint8Array[] = [];
	let length = 0;
	for await (const chunk of stream) {
		if (!(chunk instanceof Uint8Array) || (length += chunk.byteLength) > limit)
			throw new Error('Response too large');
		chunks.push(chunk);
	}
	const data = new Uint8Array(length);
	let offset = 0;
	for (const chunk of chunks) {
		data.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return data.buffer;
}

type NodeHttp = typeof import('http');

function nodeRequest(http: NodeHttp, target: URL, timeout: number, request: Parameters<Transport>[0]) {
	const { method, headers, contentType, body } = request;
	const signal = AbortSignal.timeout(timeout);
	return new Promise<Awaited<ReturnType<Transport>>>((resolve, reject) => {
		// Node never follows redirects, so a secret can never be forwarded to another address.
		const req = http.request(
			target,
			{
				method,
				signal,
				agent: false,
				headers: contentType ? { ...headers, 'Content-Type': contentType } : headers,
			},
			(res) => {
				void readLimited(res, 4 * 1024 * 1024).then((bytes) => {
					const text = new TextDecoder().decode(bytes);
					let json: unknown = null;
					try {
						json = JSON.parse(text);
					} catch {
						/* Old servers can return text for missing routes. */
					}
					resolve({ status: res.statusCode ?? 0, text, json });
				}, reject);
			},
		);
		req.on('error', reject);
		req.end(body instanceof ArrayBuffer ? new Uint8Array(body) : body);
	});
}

// requestUrl forwards custom secrets on redirects. Inject Node HTTP only on desktop.
export const desktopTransport =
	(http: NodeHttp): Transport =>
	async (request) => {
		const target = new URL(request.url);
		if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || target.username || target.password) {
			throw new Error('Not local');
		}
		return nodeRequest(http, target, target.pathname === '/heartbeat' ? 1200 : request.body ? 120000 : 10000, request);
	};

/** A PicGo server on another computer, over `http:` or `https:`, still without following redirects. */
export const remoteDesktopTransport =
	(http: NodeHttp, https: typeof import('https')): Transport =>
	async (request) => {
		const target = new URL(request.url);
		if ((target.protocol !== 'http:' && target.protocol !== 'https:') || target.username || target.password) {
			throw new Error('Not a server address');
		}
		return nodeRequest(target.protocol === 'https:' ? (https as unknown as NodeHttp) : http, target, 120000, request);
	};

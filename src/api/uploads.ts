import type { HubClient } from './client';
import { HubError } from './errors';
import type { HttpRequest, HttpResponse, Transport } from './transport';

const MAX_FILENAME_LENGTH = 255;
const MAX_EXTENSION_LENGTH = 32;
const COMPLETE_RETRIES = 2;
const FORBIDDEN_UPLOAD_HEADERS = new Set(['authorization', 'x-picgo-client']);

interface PresignData {
	objectKey: string;
	publicId: string;
	uploadUrl: string;
	method: string;
	headers: Record<string, string>;
}

function isHighSurrogate(unit: number): boolean {
	return unit >= 0xd800 && unit <= 0xdbff;
}

/** Cuts to at most `max` UTF-16 units without splitting a surrogate pair. */
function cut(text: string, max: number): string {
	if (text.length <= max) return text;
	let end = max;
	if (end > 0 && isHighSurrogate(text.charCodeAt(end - 1))) end -= 1;
	return text.slice(0, end);
}

/** The server accepts 1..255 characters; keep the extension when shortening. */
function limitFileName(fileName: string): string {
	if (fileName.length <= MAX_FILENAME_LENGTH) return fileName;
	const dot = fileName.lastIndexOf('.');
	const extension = dot > 0 ? fileName.slice(dot) : '';
	if (extension === '' || extension.length > MAX_EXTENSION_LENGTH) return cut(fileName, MAX_FILENAME_LENGTH);
	return cut(fileName.slice(0, dot), MAX_FILENAME_LENGTH - extension.length) + extension;
}

function invalidResponse(): HubError {
	return new HubError('http', 0, null, 'Invalid response from server');
}

function readPresign(json: unknown): PresignData {
	const data = (json as { data?: unknown } | null)?.data as Record<string, unknown> | null | undefined;
	if (typeof data !== 'object' || data === null) throw invalidResponse();
	const { objectKey, publicId, uploadUrl, method, headers } = data;
	if (
		typeof objectKey !== 'string' ||
		typeof publicId !== 'string' ||
		typeof uploadUrl !== 'string' ||
		typeof method !== 'string' ||
		typeof headers !== 'object' ||
		headers === null
	) {
		throw invalidResponse();
	}
	const presigned: Record<string, string> = {};
	for (const [name, value] of Object.entries(headers)) {
		if (typeof value !== 'string') throw invalidResponse();
		presigned[name] = value;
	}
	return { objectKey, publicId, uploadUrl, method, headers: presigned };
}

function resolveUploadUrl(c: HubClient, uploadUrl: string): string {
	if (uploadUrl.startsWith('https://')) return uploadUrl;
	// Development proxy only: production presigned URLs are absolute.
	if (uploadUrl.startsWith('/')) return c.apiOrigin + uploadUrl;
	throw new HubError('http', 0, null, 'Unexpected upload URL');
}

/**
 * Presign → PUT → complete. Resolves with the file's `publicId`.
 * The PUT goes straight through `transport` with only the presigned headers, so the
 * Hub token and client header never reach the storage host.
 */
export async function uploadPrivateFile(
	c: HubClient,
	transport: Transport,
	f: { fileName: string; bytes: ArrayBuffer; contentType: string | null },
): Promise<string> {
	const filename = limitFileName(f.fileName);
	const presignBody: { filename: string; contentType?: string; sizeBytes: number } = {
		filename,
		sizeBytes: f.bytes.byteLength,
	};
	if (f.contentType !== null) presignBody.contentType = f.contentType;

	const presign = readPresign(await c.request('POST', '/api/upload/private/presign', presignBody));
	if (presign.method !== 'PUT') throw new HubError('http', 0, null, 'Unexpected upload method');
	const url = resolveUploadUrl(c, presign.uploadUrl);
	// The storage host must never receive the Hub token or the client header, whatever the response says.
	if (Object.keys(presign.headers).some((name) => FORBIDDEN_UPLOAD_HEADERS.has(name.toLowerCase()))) {
		throw new HubError('http', 0, null, 'Unexpected upload headers');
	}

	const put: HttpRequest = { url, method: 'PUT', headers: presign.headers, body: f.bytes };
	const contentTypeHeader = Object.keys(presign.headers).find((name) => name.toLowerCase() === 'content-type');
	if (contentTypeHeader !== undefined) put.contentType = presign.headers[contentTypeHeader];

	let response: HttpResponse;
	try {
		response = await transport(put);
	} catch (error) {
		throw new HubError('network', 0, null, error instanceof Error ? error.message : String(error));
	}
	if (response.status < 200 || response.status >= 300) {
		throw new HubError('http', response.status, null, 'Upload failed');
	}

	// The Hub replays an identical completion, so a lost response is retried with the same body
	// instead of uploading the file again.
	const completeBody = { objectKey: presign.objectKey, publicId: presign.publicId, filename };
	for (let attempt = 0; ; attempt++) {
		try {
			await c.request('POST', '/api/upload/private/complete', completeBody);
			return presign.publicId;
		} catch (error) {
			const retryable = error instanceof HubError && error.kind === 'network' && attempt < COMPLETE_RETRIES;
			if (!retryable) throw error;
		}
	}
}

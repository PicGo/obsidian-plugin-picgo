import { describe, expect, it } from 'vitest';
import { HubClient } from '../src/api/client';
import { HubError } from '../src/api/errors';
import type { HttpRequest, HttpResponse, Transport } from '../src/api/transport';
import { uploadPrivateFile } from '../src/api/uploads';

function reply(status: number, body: unknown): HttpResponse {
	const text = typeof body === 'string' ? body : JSON.stringify(body);
	let json: unknown = null;
	try {
		json = JSON.parse(text);
	} catch {
		json = null;
	}
	return { status, text, json };
}

type PresignData = Record<string, unknown>;

function presignData(overrides: PresignData = {}): PresignData {
	return {
		objectKey: 'k',
		publicId: 'u',
		uploadUrl: 'https://r2.example/put?sig',
		method: 'PUT',
		headers: { 'Content-Type': 'image/png' },
		...overrides,
	};
}

interface SetupOptions {
	presign?: HttpResponse;
	put?: HttpResponse | Error;
	complete?: HttpResponse | Error | (HttpResponse | Error)[];
}

function setup(options: SetupOptions = {}) {
	const sent: HttpRequest[] = [];
	const presign = options.presign ?? reply(200, { success: true, data: presignData() });
	const put = options.put ?? reply(200, '');
	const completes = [
		options.complete ?? reply(200, { success: true, data: { publicId: 'u', visibility: 'private', previewUrl: 'https://p' } }),
	].flat();
	const transport: Transport = (request) => {
		sent.push(request);
		if (request.url.endsWith('/api/upload/private/presign')) return Promise.resolve(presign);
		if (request.url.endsWith('/api/upload/private/complete')) {
			const next = (completes.length > 1 ? completes.shift() : completes[0]) as HttpResponse | Error;
			return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
		}
		return put instanceof Error ? Promise.reject(put) : Promise.resolve(put);
	};
	const client = new HubClient({
		apiOrigin: 'https://api.picgo.app',
		clientVersion: '0.1.0',
		transport,
		getToken: () => 'tok',
		onUnauthorized: () => undefined,
	});
	return { client, transport, sent };
}

function bodyOf(request: HttpRequest): Record<string, unknown> {
	if (typeof request.body !== 'string') throw new Error('expected a string body');
	return JSON.parse(request.body) as Record<string, unknown>;
}

function find(sent: HttpRequest[], predicate: (r: HttpRequest) => boolean): HttpRequest {
	const request = sent.find(predicate);
	if (!request) throw new Error('request not found');
	return request;
}

const isApi = (r: HttpRequest, suffix: string) => r.url === `https://api.picgo.app/api/upload/private/${suffix}`;

async function catchError(promise: Promise<unknown>): Promise<HubError> {
	try {
		await promise;
	} catch (error) {
		expect(error).toBeInstanceOf(HubError);
		return error as HubError;
	}
	throw new Error('expected the upload to fail');
}

describe('uploadPrivateFile', () => {
	it('presigns, PUTs only the presigned headers, completes and returns the publicId', async () => {
		const { client, transport, sent } = setup();
		const bytes = new Uint8Array([1, 2, 3]).buffer;
		const publicId = await uploadPrivateFile(client, transport, { fileName: 'a.png', bytes, contentType: 'image/png' });
		expect(publicId).toBe('u');

		const presign = find(sent, (r) => isApi(r, 'presign'));
		expect(presign.method).toBe('POST');
		expect(bodyOf(presign)).toEqual({ filename: 'a.png', contentType: 'image/png', sizeBytes: 3 });
		expect(presign.headers.Authorization).toBe('Bearer tok');

		const put = find(sent, (r) => r.url.startsWith('https://r2.example'));
		expect(put.method).toBe('PUT');
		expect(put.url).toBe('https://r2.example/put?sig');
		expect(put.headers).toEqual({ 'Content-Type': 'image/png' });
		expect(put.contentType).toBe('image/png');
		expect(put.body).toBe(bytes);

		const completeRequest = find(sent, (r) => isApi(r, 'complete'));
		expect(completeRequest.method).toBe('POST');
		expect(bodyOf(completeRequest)).toEqual({ objectKey: 'k', publicId: 'u', filename: 'a.png' });
		expect(sent.map((r) => r.method)).toEqual(['POST', 'PUT', 'POST']);
	});

	it('omits contentType from the presign body when it is null', async () => {
		const { client, transport, sent } = setup();
		await uploadPrivateFile(client, transport, { fileName: 'a.bin', bytes: new ArrayBuffer(0), contentType: null });
		const body = bodyOf(find(sent, (r) => isApi(r, 'presign')));
		expect(body).toEqual({ filename: 'a.bin', sizeBytes: 0 });
		expect('contentType' in body).toBe(false);
	});

	it('sends no contentType on the PUT when the presigned headers have none', async () => {
		const { client, transport, sent } = setup({
			presign: reply(200, { success: true, data: presignData({ headers: { 'x-amz-meta': 'v' } }) }),
		});
		await uploadPrivateFile(client, transport, { fileName: 'a.png', bytes: new ArrayBuffer(1), contentType: null });
		const put = find(sent, (r) => r.method === 'PUT');
		expect(put.headers).toEqual({ 'x-amz-meta': 'v' });
		expect(put.contentType).toBeUndefined();
	});

	it('finds the presigned content type case-insensitively', async () => {
		const { client, transport, sent } = setup({
			presign: reply(200, { success: true, data: presignData({ headers: { 'content-type': 'video/mp4' } }) }),
		});
		await uploadPrivateFile(client, transport, { fileName: 'a.mp4', bytes: new ArrayBuffer(1), contentType: 'video/mp4' });
		const put = find(sent, (r) => r.method === 'PUT');
		expect(put.headers).toEqual({ 'content-type': 'video/mp4' });
		expect(put.contentType).toBe('video/mp4');
	});

	it('resolves a relative upload URL against the API origin and still sends only presigned headers', async () => {
		const { client, transport, sent } = setup({
			presign: reply(200, {
				success: true,
				data: presignData({ uploadUrl: '/api/upload/put/k?ct=image%2Fpng' }),
			}),
		});
		await uploadPrivateFile(client, transport, { fileName: 'a.png', bytes: new ArrayBuffer(1), contentType: 'image/png' });
		const put = find(sent, (r) => r.method === 'PUT');
		expect(put.url).toBe('https://api.picgo.app/api/upload/put/k?ct=image%2Fpng');
		expect(put.headers).toEqual({ 'Content-Type': 'image/png' });
	});

	it('rejects an unexpected upload URL without sending the PUT', async () => {
		for (const uploadUrl of ['http://r2.example/put', 'ftp://x/y', 'r2.example/put', '']) {
			const { client, transport, sent } = setup({
				presign: reply(200, { success: true, data: presignData({ uploadUrl }) }),
			});
			const error = await catchError(
				uploadPrivateFile(client, transport, { fileName: 'a.png', bytes: new ArrayBuffer(1), contentType: null }),
			);
			expect(error).toMatchObject({ kind: 'http', status: 0, code: null, message: 'Unexpected upload URL' });
			expect(sent.map((r) => r.method)).toEqual(['POST']);
		}
	});

	it('rejects a non-PUT upload method without sending the PUT', async () => {
		const { client, transport, sent } = setup({
			presign: reply(200, { success: true, data: presignData({ method: 'POST' }) }),
		});
		const error = await catchError(
			uploadPrivateFile(client, transport, { fileName: 'a.png', bytes: new ArrayBuffer(1), contentType: null }),
		);
		expect(error).toMatchObject({ kind: 'http', status: 0, code: null, message: 'Unexpected upload method' });
		expect(sent.map((r) => r.method)).toEqual(['POST']);
	});

	it('retries a lost complete response with the same body and does not presign again', async () => {
		const okComplete = reply(200, { success: true, data: { publicId: 'u', visibility: 'private', previewUrl: 'https://p' } });
		const { client, transport, sent } = setup({ complete: [new Error('offline'), okComplete] });
		const publicId = await uploadPrivateFile(client, transport, { fileName: 'a.png', bytes: new ArrayBuffer(1), contentType: 'image/png' });
		expect(publicId).toBe('u');
		expect(sent.filter((r) => isApi(r, 'presign'))).toHaveLength(1);
		const completes = sent.filter((r) => isApi(r, 'complete'));
		expect(completes).toHaveLength(2);
		expect(bodyOf(completes[1] as HttpRequest)).toEqual(bodyOf(completes[0] as HttpRequest));
	});

	it('gives up after two retries of complete and does not retry http errors', async () => {
		const offline = setup({ complete: new Error('offline') });
		await expect(
			uploadPrivateFile(offline.client, offline.transport, { fileName: 'a.png', bytes: new ArrayBuffer(1), contentType: null }),
		).rejects.toMatchObject({ kind: 'network' });
		expect(offline.sent.filter((r) => isApi(r, 'complete'))).toHaveLength(3);

		const refused = setup({ complete: reply(413, { success: false, code: 'QUOTA_EXCEEDED', message: 'q' }) });
		await expect(
			uploadPrivateFile(refused.client, refused.transport, { fileName: 'a.png', bytes: new ArrayBuffer(1), contentType: null }),
		).rejects.toMatchObject({ status: 413 });
		expect(refused.sent.filter((r) => isApi(r, 'complete'))).toHaveLength(1);
	});

	it('fails with HubError and skips complete when the PUT returns 403', async () => {
		const { client, transport, sent } = setup({ put: reply(403, 'Forbidden') });
		const error = await catchError(
			uploadPrivateFile(client, transport, { fileName: 'a.png', bytes: new ArrayBuffer(1), contentType: 'image/png' }),
		);
		expect(error).toMatchObject({ kind: 'http', status: 403, code: null, message: 'Upload failed' });
		expect(sent.some((r) => isApi(r, 'complete'))).toBe(false);
	});

	it('wraps a PUT network failure and skips complete', async () => {
		const { client, transport, sent } = setup({ put: new Error('socket hang up') });
		const error = await catchError(
			uploadPrivateFile(client, transport, { fileName: 'a.png', bytes: new ArrayBuffer(1), contentType: null }),
		);
		expect(error).toMatchObject({ kind: 'network', status: 0 });
		expect(sent.some((r) => isApi(r, 'complete'))).toBe(false);
	});

	it('propagates presign errors without a PUT', async () => {
		const { client, transport, sent } = setup({
			presign: reply(415, { success: false, code: 'FORBIDDEN_EXTENSION', message: 'Nope' }),
		});
		await expect(
			uploadPrivateFile(client, transport, { fileName: 'a.exe', bytes: new ArrayBuffer(1), contentType: null }),
		).rejects.toMatchObject({ status: 415, code: 'FORBIDDEN_EXTENSION' });
		expect(sent).toHaveLength(1);
	});

	it('truncates long file names to 255 UTF-16 units keeping the extension', async () => {
		const { client, transport, sent } = setup();
		await uploadPrivateFile(client, transport, {
			fileName: `${'a'.repeat(300)}.png`,
			bytes: new ArrayBuffer(1),
			contentType: null,
		});
		const expected = `${'a'.repeat(251)}.png`;
		expect(expected).toHaveLength(255);
		expect(bodyOf(find(sent, (r) => isApi(r, 'presign'))).filename).toBe(expected);
		expect(bodyOf(find(sent, (r) => isApi(r, 'complete'))).filename).toBe(expected);
	});

	it('does not split a surrogate pair when truncating', async () => {
		const { client, transport, sent } = setup();
		// 253 ASCII + one astral char (2 units) would end at 255 before ".png"; with ".png" the base must shrink to 251.
		const fileName = `${'a'.repeat(250)}😀😀.png`;
		await uploadPrivateFile(client, transport, { fileName, bytes: new ArrayBuffer(1), contentType: null });
		const filename = bodyOf(find(sent, (r) => isApi(r, 'presign'))).filename as string;
		expect(filename).toBe(`${'a'.repeat(250)}.png`);
		expect(filename.length).toBeLessThanOrEqual(255);
	});

	it('truncates safely when there is no usable extension', async () => {
		const { client, transport, sent } = setup();
		await uploadPrivateFile(client, transport, {
			fileName: `${'a'.repeat(254)}😀`,
			bytes: new ArrayBuffer(1),
			contentType: null,
		});
		expect(bodyOf(find(sent, (r) => isApi(r, 'presign'))).filename).toBe('a'.repeat(254));
	});

	it('leaves short file names untouched', async () => {
		const { client, transport, sent } = setup();
		await uploadPrivateFile(client, transport, { fileName: '图片 1.png', bytes: new ArrayBuffer(1), contentType: null });
		expect(bodyOf(find(sent, (r) => isApi(r, 'presign'))).filename).toBe('图片 1.png');
	});
});

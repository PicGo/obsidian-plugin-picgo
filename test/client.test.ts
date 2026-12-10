import { describe, expect, it, vi } from 'vitest';
import { HubClient } from '../src/api/client';
import { HubError } from '../src/api/errors';
import type { HttpRequest, HttpResponse, Transport } from '../src/api/transport';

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

function setup(response: HttpResponse | Error, token: string | null = 'tok') {
	const sent: HttpRequest[] = [];
	const transport: Transport = (request) => {
		sent.push(request);
		return response instanceof Error ? Promise.reject(response) : Promise.resolve(response);
	};
	const onUnauthorized = vi.fn();
	const client = new HubClient({
		apiOrigin: 'https://api.picgo.app',
		clientVersion: '0.1.0',
		transport,
		getToken: () => token,
		onUnauthorized,
	});
	return { client, sent, onUnauthorized };
}

async function catchError(promise: Promise<unknown>): Promise<HubError> {
	try {
		await promise;
	} catch (error) {
		expect(error).toBeInstanceOf(HubError);
		return error as HubError;
	}
	throw new Error('expected the request to fail');
}

describe('HubClient', () => {
	it('sends authenticated requests with the client header', async () => {
		const { client, sent } = setup(reply(200, { success: true, data: { items: [] } }));
		const json = await client.request('GET', '/api/pages?limit=1');
		expect(sent[0]).toMatchObject({
			url: 'https://api.picgo.app/api/pages?limit=1',
			method: 'GET',
			headers: { Authorization: 'Bearer tok', 'X-PicGo-Client': 'obsidian/0.1.0' },
		});
		expect(sent[0]?.body).toBeUndefined();
		expect(json).toEqual({ success: true, data: { items: [] } });
	});

	it('sends a JSON body with a content type', async () => {
		const { client, sent } = setup(reply(200, { success: true, data: {} }));
		await client.request('POST', '/api/pages', { id: 'x' });
		expect(sent[0]).toMatchObject({ body: '{"id":"x"}', contentType: 'application/json' });
	});

	it('omits Authorization when auth is false', async () => {
		const { client, sent } = setup(reply(200, { success: true, token: 't' }));
		await client.request('POST', '/api/tokens/exchange', {}, { auth: false });
		expect(sent[0]?.headers.Authorization).toBeUndefined();
		expect(sent[0]?.headers['X-PicGo-Client']).toBe('obsidian/0.1.0');
	});

	it('omits Authorization when there is no token', async () => {
		const { client, sent } = setup(reply(200, { success: true, data: {} }), null);
		await client.request('GET', '/api/pages');
		expect(sent[0]?.headers.Authorization).toBeUndefined();
	});

	it('calls onUnauthorized once and throws on a plain-text 401', async () => {
		const { client, onUnauthorized } = setup(reply(401, 'Unauthorized'));
		const error = await catchError(client.request('GET', '/api/pages'));
		expect(error).toMatchObject({ kind: 'http', status: 401, code: null, message: 'Unauthorized' });
		expect(onUnauthorized).toHaveBeenCalledTimes(1);
	});

	it('does not call onUnauthorized for unauthenticated requests', async () => {
		const { client, onUnauthorized } = setup(reply(401, 'Unauthorized'));
		await catchError(client.request('POST', '/api/tokens/exchange', {}, { auth: false }));
		expect(onUnauthorized).not.toHaveBeenCalled();
	});

	it('keeps code, message and details of an error response', async () => {
		const { client, onUnauthorized } = setup(
			reply(409, { success: false, code: 'PAGE_COUNT_LIMIT', message: 'Too many pages', details: { total: 3, limit: 3 } }),
		);
		const error = await catchError(client.request('POST', '/api/pages', { id: 'x' }));
		expect(error).toMatchObject({
			kind: 'http',
			status: 409,
			code: 'PAGE_COUNT_LIMIT',
			message: 'Too many pages',
			details: { total: 3, limit: 3 },
		});
		expect(onUnauthorized).not.toHaveBeenCalled();
	});

	it('uses the response text when an error body is not JSON', async () => {
		const { client } = setup(reply(502, 'Bad Gateway'));
		const error = await catchError(client.request('GET', '/api/pages'));
		expect(error).toMatchObject({ kind: 'http', status: 502, code: null, message: 'Bad Gateway' });
	});

	it('uses a generic message when an error body is empty', async () => {
		const { client } = setup(reply(500, ''));
		const error = await catchError(client.request('GET', '/api/pages'));
		expect(error).toMatchObject({ kind: 'http', status: 500, code: null, message: 'HTTP 500' });
	});

	it('treats success false as an error even for 2xx', async () => {
		const { client } = setup(reply(200, { success: false, code: 'NOPE', message: 'No' }));
		const error = await catchError(client.request('GET', '/api/pages'));
		expect(error).toMatchObject({ kind: 'http', status: 200, code: 'NOPE', message: 'No' });
	});

	it('wraps transport failures as network errors', async () => {
		const { client } = setup(new Error('socket hang up'));
		const error = await catchError(client.request('GET', '/api/pages'));
		expect(error).toMatchObject({ kind: 'network', status: 0, code: null });
	});

	it('rejects a 2xx response that is not JSON', async () => {
		const { client } = setup(reply(200, '<html>oops</html>'));
		const error = await catchError(client.request('GET', '/api/pages'));
		expect(error).toMatchObject({ kind: 'http', status: 200, code: null });
	});
});

import { describe, expect, it } from 'vitest';
import { HubClient } from '../src/api/client';
import { HubError } from '../src/api/errors';
import {
	createPage,
	getPage,
	preflightPage,
	probePages,
	publishPage,
	saveDraft,
	withdrawPage,
} from '../src/api/pages';
import type { HttpRequest, HttpResponse, Transport } from '../src/api/transport';

function reply(status: number, body: unknown): HttpResponse {
	const text = JSON.stringify(body);
	return { status, text, json: body };
}

function setup(response: HttpResponse) {
	const sent: HttpRequest[] = [];
	const transport: Transport = (request) => {
		sent.push(request);
		return Promise.resolve(response);
	};
	const client = new HubClient({
		apiOrigin: 'https://api.picgo.app',
		clientVersion: '0.1.0',
		transport,
		getToken: () => 'tok',
		onUnauthorized: () => undefined,
	});
	return { client, sent };
}

function bodyOf(request: HttpRequest): Record<string, unknown> {
	if (typeof request.body !== 'string') throw new Error('expected a string body');
	return JSON.parse(request.body) as Record<string, unknown>;
}

function last(sent: HttpRequest[]): HttpRequest {
	const request = sent.at(-1);
	if (!request) throw new Error('no request was sent');
	return request;
}

const detail = {
	id: 'p1',
	draftVersion: 2,
	publicationVersion: 0,
	online: false,
	publicUrl: null,
	draftUrl: 'https://cloud.picgo.app/d/p1',
};

describe('pages API', () => {
	it('probes the page list with limit=1', async () => {
		const { client, sent } = setup(reply(200, { success: true, data: { items: [], total: 0 } }));
		await expect(probePages(client)).resolves.toBeUndefined();
		expect(last(sent)).toMatchObject({ method: 'GET', url: 'https://api.picgo.app/api/pages?limit=1' });
	});

	it('propagates probe failures', async () => {
		const { client } = setup(reply(403, { success: false, code: 'FORBIDDEN', message: 'No pages' }));
		await expect(probePages(client)).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
		await expect(probePages(client)).rejects.toBeInstanceOf(HubError);
	});

	it('creates a page with a chosen id and returns data', async () => {
		const { client, sent } = setup(reply(200, { success: true, data: detail }));
		await expect(createPage(client, 'p1')).resolves.toEqual(detail);
		expect(last(sent)).toMatchObject({ method: 'POST', url: 'https://api.picgo.app/api/pages' });
		expect(bodyOf(last(sent))).toEqual({ id: 'p1' });
	});

	it('gets a page with the id percent-encoded', async () => {
		const { client, sent } = setup(reply(200, { success: true, data: detail }));
		await expect(getPage(client, 'a/b c')).resolves.toEqual(detail);
		expect(last(sent)).toMatchObject({ method: 'GET', url: 'https://api.picgo.app/api/pages/a%2Fb%20c' });
	});

	it('saves a draft with exactly the strict body fields', async () => {
		const { client, sent } = setup(reply(200, { success: true, data: detail }));
		await expect(
			saveDraft(client, 'p1', {
				markdown: 'm',
				title: 't',
				draftVersion: 2,
				assets: [{ path: 'assets/a.png', publicId: 'u' }],
			}),
		).resolves.toEqual(detail);
		expect(last(sent)).toMatchObject({ method: 'PUT', url: 'https://api.picgo.app/api/pages/p1/draft' });
		expect(bodyOf(last(sent))).toEqual({
			markdown: 'm',
			title: 't',
			draftVersion: 2,
			coverPath: null,
			assets: [{ path: 'assets/a.png', publicId: 'u' }],
			requireCompleteAssets: true,
		});
	});

	it('does not leak extra input fields into the draft body', async () => {
		const { client, sent } = setup(reply(200, { success: true, data: detail }));
		const input = { markdown: 'm', title: 't', draftVersion: 1, assets: [], extra: 'x' };
		await saveDraft(client, 'p1', input);
		expect(Object.keys(bodyOf(last(sent))).sort()).toEqual([
			'assets',
			'coverPath',
			'draftVersion',
			'markdown',
			'requireCompleteAssets',
			'title',
		]);
	});

	it('preflights with POST and no body, encoding the id', async () => {
		const data = { draftVersion: 2, publicationVersion: 0, confirmation: null, privateAssets: [] };
		const { client, sent } = setup(reply(200, { success: true, data }));
		await expect(preflightPage(client, 'a/b')).resolves.toEqual(data);
		expect(last(sent)).toMatchObject({ method: 'POST', url: 'https://api.picgo.app/api/pages/a%2Fb/preflight' });
		expect(last(sent).body).toBeUndefined();
	});

	it('publishes with the strict body', async () => {
		const data = { id: 'p1', online: true, publicUrl: 'https://x', publicationVersion: 1, cacheWindowSeconds: 60 };
		const { client, sent } = setup(reply(200, { success: true, data }));
		await expect(
			publishPage(client, 'p1', { key: 'k', publicationVersion: 0, draftVersion: 2, confirmation: null }),
		).resolves.toEqual(data);
		expect(last(sent)).toMatchObject({ method: 'POST', url: 'https://api.picgo.app/api/pages/p1/publish' });
		expect(bodyOf(last(sent))).toEqual({
			key: 'k',
			publicationVersion: 0,
			draftVersion: 2,
			confirmation: null,
		});
	});

	it('withdraws with the strict body', async () => {
		const data = { id: 'p1', online: false, publicUrl: null, publicationVersion: 2 };
		const { client, sent } = setup(reply(200, { success: true, data }));
		await expect(withdrawPage(client, 'p1', { key: 'k', publicationVersion: 1 })).resolves.toEqual(data);
		expect(last(sent)).toMatchObject({ method: 'POST', url: 'https://api.picgo.app/api/pages/p1/withdraw' });
		expect(bodyOf(last(sent))).toEqual({ key: 'k', publicationVersion: 1 });
	});

	it('surfaces server errors from page calls', async () => {
		const { client } = setup(
			reply(409, { success: false, code: 'PAGE_DRAFT_CONFLICT', message: 'Conflict', details: { draftVersion: 5 } }),
		);
		await expect(saveDraft(client, 'p1', { markdown: '', title: 't', draftVersion: 1, assets: [] })).rejects.toMatchObject({
			status: 409,
			code: 'PAGE_DRAFT_CONFLICT',
			details: { draftVersion: 5 },
		});
	});
});

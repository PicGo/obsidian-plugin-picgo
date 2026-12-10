import { describe, expect, it, vi } from 'vitest';
import { HubClient } from '../src/api/client';
import { HubError } from '../src/api/errors';
import { exchangeCode, revokeCurrentToken } from '../src/api/tokens';
import type { HttpRequest, HttpResponse, Transport } from '../src/api/transport';
import { TokenStore, type SecretBackend } from '../src/auth/token-store';
import { TOKEN_SECRET_ID } from '../src/constants';

function setup(status: number, body: unknown) {
	const sent: HttpRequest[] = [];
	const transport: Transport = (request) => {
		sent.push(request);
		const response: HttpResponse = { status, text: JSON.stringify(body), json: body };
		return Promise.resolve(response);
	};
	const onUnauthorized = vi.fn();
	const client = new HubClient({
		apiOrigin: 'https://api.picgo.app',
		clientVersion: '0.1.0',
		transport,
		getToken: () => 'existing-token',
		onUnauthorized,
	});
	return { client, sent, onUnauthorized };
}

describe('exchangeCode', () => {
	it('posts the code, verifier, client and device name without authorization', async () => {
		const { client, sent } = setup(200, { success: true, token: 'tok' });
		const token = await exchangeCode(client, { code: 'k', verifier: 'v', deviceName: 'My Phone' });
		expect(token).toBe('tok');
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatchObject({ url: 'https://api.picgo.app/api/tokens/exchange', method: 'POST' });
		expect(JSON.parse(sent[0]?.body as string)).toEqual({
			code: 'k',
			verifier: 'v',
			client: 'obsidian',
			deviceName: 'My Phone',
		});
		expect(sent[0]?.headers.Authorization).toBeUndefined();
	});

	it('does not notify about 401 on the unauthenticated exchange', async () => {
		const { client, onUnauthorized } = setup(401, { success: false, message: 'nope' });
		await expect(exchangeCode(client, { code: 'k', verifier: 'v', deviceName: 'd' })).rejects.toBeInstanceOf(HubError);
		expect(onUnauthorized).not.toHaveBeenCalled();
	});

	it.each([{ success: true }, { success: true, token: '' }, { success: true, token: 7 }])(
		'rejects a response without a usable token: %j',
		async (body) => {
			const { client } = setup(200, body);
			await expect(exchangeCode(client, { code: 'k', verifier: 'v', deviceName: 'd' })).rejects.toMatchObject({
				name: 'HubError',
				kind: 'http',
				status: 200,
				code: null,
				message: 'Invalid token response',
			});
		},
	);
});

describe('revokeCurrentToken', () => {
	it('deletes the current token with authorization', async () => {
		const { client, sent } = setup(200, { success: true });
		await revokeCurrentToken(client);
		expect(sent[0]).toMatchObject({ url: 'https://api.picgo.app/api/tokens/current', method: 'DELETE' });
		expect(sent[0]?.headers.Authorization).toBe('Bearer existing-token');
	});
});

describe('TokenStore', () => {
	function memoryBackend(initial: Record<string, string> = {}): SecretBackend & { data: Record<string, string> } {
		const data = { ...initial };
		return {
			data,
			getSecret: (id) => data[id] ?? null,
			setSecret: (id, secret) => {
				data[id] = secret;
			},
		};
	}

	it('returns null when nothing is stored', () => {
		expect(new TokenStore(memoryBackend()).get()).toBeNull();
	});

	it('stores the token under the picgo-token secret id', () => {
		const backend = memoryBackend();
		const store = new TokenStore(backend);
		store.set('tok');
		expect(backend.data[TOKEN_SECRET_ID]).toBe('tok');
		expect(store.get()).toBe('tok');
	});

	it('clears by writing an empty string and treats it as no token', () => {
		const backend = memoryBackend({ [TOKEN_SECRET_ID]: 'tok' });
		const store = new TokenStore(backend);
		store.clear();
		expect(backend.data[TOKEN_SECRET_ID]).toBe('');
		expect(store.get()).toBeNull();
	});
});

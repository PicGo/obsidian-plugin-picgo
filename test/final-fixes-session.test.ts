import { describe, expect, it, vi } from 'vitest';
import { HubClient } from '../src/api/client';
import { describeError, HubError } from '../src/api/errors';
import type { HttpResponse, Transport } from '../src/api/transport';
import { uploadPrivateFile } from '../src/api/uploads';
import { SessionGeneration } from '../src/auth/generation';
import { LoginFlow, type LoginDeps, type PendingLogin } from '../src/auth/login';
import { isResumableManualLogin } from '../src/auth/pending';
import { signOutOnce } from '../src/auth/sign-out';
import { setLocale } from '../src/i18n';
import { describeAffectedPages } from '../src/publish/affected';
import { httpUrlOrNull } from '../src/publish/binding';
import { DEFAULT_DATA, switchEnvironment, type PluginData } from '../src/publish/state';
import { toUserError } from '../src/publish/user-error';

const PORTAL = 'https://cloud.picgo.app';

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function loginSetup(exchange: LoginDeps['exchange'] = () => Promise.resolve('tok')) {
	const generation = new SessionGeneration();
	const store: { pending: PendingLogin | null; token: string | null } = { pending: null, token: null };
	const openUrl = vi.fn<(url: string) => void>();
	const savePending = vi.fn((pending: PendingLogin | null) => {
		store.pending = pending;
	});
	const flow = new LoginFlow({
		loadPending: () => store.pending,
		savePending,
		openUrl,
		now: () => 1_000_000,
		exchange,
		saveToken: (token) => {
			store.token = token;
		},
		generation,
	});
	return { flow, generation, store, openUrl, savePending };
}

describe('C1 login generation', () => {
	it('does not store the token when the environment switched after the exchange started', async () => {
		const exchange = deferred<string>();
		const { flow, generation, store } = loginSetup(() => exchange.promise);
		await flow.start('app', PORTAL);
		const state = (store.pending as PendingLogin).state;
		const callback = flow.handleCallback({ code: 'k', state });
		generation.invalidate(); // setEnvironment
		exchange.resolve('old-environment-token');
		await expect(callback).resolves.toBe('superseded');
		expect(store.token).toBeNull();
	});

	it('does not store the token of a manual code when the session changed meanwhile', async () => {
		const exchange = deferred<string>();
		const { flow, generation, store } = loginSetup(() => exchange.promise);
		await flow.start('manual', PORTAL);
		const submitted = flow.submitManualCode('k');
		generation.invalidate();
		exchange.resolve('t');
		await expect(submitted).resolves.toBe('superseded');
		expect(store.token).toBeNull();
	});

	it('does not save a pending login when the environment switched while PKCE was prepared', async () => {
		const { flow, generation, store, openUrl, savePending } = loginSetup();
		const started = flow.start('app', PORTAL);
		generation.invalidate();
		await expect(started).resolves.toBe(false);
		expect(savePending).not.toHaveBeenCalled();
		expect(store.pending).toBeNull();
		expect(openUrl).not.toHaveBeenCalled();
	});

	it('stores the token and reports ok when nothing changed', async () => {
		const { flow, store } = loginSetup();
		await flow.start('app', PORTAL);
		await expect(flow.handleCallback({ code: 'k', state: (store.pending as PendingLogin).state })).resolves.toBe('ok');
		expect(store.token).toBe('tok');
	});

	it('keeps the new token when a sign-out finishes after a new login', async () => {
		const revoke = deferred<void>();
		const generation = new SessionGeneration();
		const store = { token: 'old' as string | null };
		const signingOut = signOutOnce(generation, {
			revoke: () => revoke.promise,
			clearToken: () => {
				store.token = null;
			},
		});
		// A new login completes while the revocation is still in flight.
		const flow = new LoginFlow({
			loadPending: () => ({ state: 's', verifier: 'v', mode: 'app', expiresAt: 2_000_000 }),
			savePending: () => undefined,
			openUrl: () => undefined,
			now: () => 1_000_000,
			exchange: () => Promise.resolve('new'),
			saveToken: (token) => {
				store.token = token;
			},
			generation,
		});
		await expect(flow.handleCallback({ code: 'k', state: 's' })).resolves.toBe('ok');
		revoke.resolve();
		await expect(signingOut).resolves.toEqual({ revoked: true, cleared: false });
		expect(store.token).toBe('new');
	});

	it('clears the token when nothing else happened, and treats a 401 as revoked', async () => {
		const store = { token: 'old' as string | null };
		const result = await signOutOnce(new SessionGeneration(), {
			revoke: () => Promise.reject(new HubError('http', 401, null, 'Unauthorized')),
			clearToken: () => {
				store.token = null;
			},
		});
		expect(result).toEqual({ revoked: true, cleared: true });
		expect(store.token).toBeNull();
	});

	it('reports a failed revocation but still clears', async () => {
		const result = await signOutOnce(new SessionGeneration(), {
			revoke: () => Promise.reject(new HubError('network', 0, null, 'offline')),
			clearToken: () => undefined,
		});
		expect(result).toEqual({ revoked: false, cleared: true });
	});

	it('invalidates a login that is exchanging when sign-out starts', async () => {
		const exchange = deferred<string>();
		const { flow, generation, store } = loginSetup(() => exchange.promise);
		await flow.start('app', PORTAL);
		const callback = flow.handleCallback({ code: 'k', state: (store.pending as PendingLogin).state });
		await signOutOnce(generation, { revoke: () => Promise.resolve(), clearToken: () => undefined });
		exchange.resolve('t');
		await expect(callback).resolves.toBe('superseded');
		expect(store.token).toBeNull();
	});
});

describe('C2 resumable manual login', () => {
	const pending = (mode: 'app' | 'manual', expiresAt: number): PendingLogin => ({ state: 's', verifier: 'v', mode, expiresAt });
	it('is offered only for an unexpired manual login', () => {
		expect(isResumableManualLogin(pending('manual', 100), 100)).toBe(true);
		expect(isResumableManualLogin(pending('manual', 100), 101)).toBe(false);
		expect(isResumableManualLogin(pending('app', 100), 50)).toBe(false);
		expect(isResumableManualLogin(null, 50)).toBe(false);
	});
});

describe('C3 environment switch', () => {
	function dataOf(): PluginData {
		return { ...DEFAULT_DATA, assetCache: { a: 'p' }, pages: { x: { draftVersion: 1, publicationVersion: 1 } } };
	}

	it('clears the token first, then persists the new environment', async () => {
		const calls: string[] = [];
		const data = dataOf();
		await switchEnvironment(data, 'staging', {
			invalidateSession: () => calls.push('invalidate'),
			clearToken: () => calls.push('token'),
			clearPendingLogin: () => calls.push('pending'),
			save: () => {
				calls.push(`save ${data.environment}`);
				return Promise.resolve();
			},
		});
		expect(calls).toEqual(['invalidate', 'token', 'pending', 'save staging']);
		expect(data).toEqual({ environment: 'staging', assetCache: {}, pages: {} });
	});

	it('restores the previous environment and data when persisting fails, after the token is gone', async () => {
		const data = dataOf();
		const clearToken = vi.fn();
		await expect(
			switchEnvironment(data, 'staging', {
				invalidateSession: () => undefined,
				clearToken,
				clearPendingLogin: () => undefined,
				save: () => Promise.reject(new Error('disk full')),
			}),
		).rejects.toThrow('disk full');
		expect(clearToken).toHaveBeenCalledTimes(1);
		expect(data.environment).toBe('production');
		expect(data.assetCache).toEqual({ a: 'p' });
		expect(data.pages).toEqual({ x: { draftVersion: 1, publicationVersion: 1 } });
	});

	it('restores the previous environment when clearing the pending login throws', async () => {
		const data = dataOf();
		await expect(
			switchEnvironment(data, 'staging', {
				invalidateSession: () => undefined,
				clearToken: () => undefined,
				clearPendingLogin: () => {
					throw new Error('storage');
				},
				save: () => Promise.resolve(),
			}),
		).rejects.toThrow('storage');
		expect(data.environment).toBe('production');
	});
});

describe('C4 server text stays out of notices', () => {
	const SECRET = 'Bearer sk-PLACEHOLDER-TOKEN';

	it('shows a fixed message and the status for an unmapped HubError', () => {
		const { message } = toUserError(new HubError('http', 500, 'WHATEVER', `boom ${SECRET}`), 'https://p');
		expect(message).not.toContain(SECRET);
		expect(message).not.toContain('boom');
		expect(message).toContain('500');
	});

	it('does not show an HTML error page or unexpected JSON', () => {
		const html = toUserError(new HubError('http', 502, null, '<html><body>Bad gateway sk-PLACEHOLDER</body></html>'), 'https://p');
		expect(html.message).not.toContain('html');
		expect(html.message).not.toContain('PLACEHOLDER');
		expect(html.message).toContain('502');
		expect(describeError(new HubError('http', 200, null, 'Invalid response from server')).vars).toEqual({ status: 200 });
	});

	it('does not echo the server message of a FORBIDDEN that is not the pages-disabled one', () => {
		expect(toUserError(new HubError('http', 403, 'FORBIDDEN', SECRET), 'https://p').message).not.toContain(SECRET);
	});

	it('keeps known code mappings', () => {
		expect(describeError(new HubError('http', 413, 'QUOTA_EXCEEDED', 'x')).key).toBe('error.quotaExceeded');
	});

	it('has a Chinese generic message that carries the status and no server text', () => {
		setLocale('zh');
		try {
			const { message } = toUserError(new HubError('http', 500, 'X', SECRET), 'https://p');
			expect(message).toContain('500');
			expect(message).not.toContain(SECRET);
		} finally {
			setLocale('en');
		}
	});

	it('lets the 401 through when onUnauthorized throws', async () => {
		const transport: Transport = () => Promise.resolve({ status: 401, text: 'Unauthorized', json: null } satisfies HttpResponse);
		const client = new HubClient({
			apiOrigin: 'https://api.picgo.app',
			clientVersion: '0.1.0',
			transport,
			getToken: () => 'tok',
			onUnauthorized: () => {
				throw new Error('listener exploded');
			},
		});
		await expect(client.request('GET', '/api/pages')).rejects.toMatchObject({ kind: 'http', status: 401 });
	});
});

describe('C5 presigned headers', () => {
	function uploadWith(headers: Record<string, string>) {
		const sent: string[] = [];
		const transport: Transport = (request) => {
			sent.push(request.method);
			const body = {
				success: true,
				data: { objectKey: 'k', publicId: 'u', uploadUrl: 'https://r2.example/put', method: 'PUT', headers },
			};
			return Promise.resolve({ status: 200, text: JSON.stringify(body), json: body });
		};
		const client = new HubClient({
			apiOrigin: 'https://api.picgo.app',
			clientVersion: '0.1.0',
			transport,
			getToken: () => 'tok',
			onUnauthorized: () => undefined,
		});
		return { sent, run: () => uploadPrivateFile(client, transport, { fileName: 'a.png', bytes: new ArrayBuffer(1), contentType: null }) };
	}

	it.each(['Authorization', 'authorization', 'X-PicGo-Client', 'x-picgo-client'])('rejects a presign that sets %s and sends no PUT', async (name) => {
		const { sent, run } = uploadWith({ [name]: 'v' });
		await expect(run()).rejects.toMatchObject({ kind: 'http', status: 0, code: null, message: 'Unexpected upload headers' });
		expect(sent).toEqual(['POST']);
	});
});

describe('C6 page link', () => {
	it('allows only http(s) addresses', () => {
		expect(httpUrlOrNull('https://p.picgo.app/p/abc/1')).toBe('https://p.picgo.app/p/abc/1');
		expect(httpUrlOrNull('http://localhost:8787/x')).toBe('http://localhost:8787/x');
		for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'obsidian://open', 'mailto:a@b.c', 'not a url', '']) {
			expect(httpUrlOrNull(bad)).toBeNull();
		}
	});
});

describe('C7 affected pages', () => {
	const file = (affectedPageCount: number, titles: string[]) => ({
		publicId: 'p',
		fileName: 'a.png',
		affectedPageCount,
		affectedPages: titles.map((title, i) => ({ id: String(i), title })),
	});

	it('shows the count, the example titles and how many more there are', () => {
		expect(describeAffectedPages(file(24, ['A', 'B']))).toEqual([
			'Pages using this file: 24',
			'Examples: A, B',
			'and 22 more',
		]);
	});

	it('does not add "more" when every page is listed', () => {
		expect(describeAffectedPages(file(2, ['A', 'B']))).toEqual(['Pages using this file: 2', 'Examples: A, B']);
	});

	it('shows only the count when no titles came back, and nothing for an unused file', () => {
		expect(describeAffectedPages(file(3, []))).toEqual(['Pages using this file: 3']);
		expect(describeAffectedPages(file(0, []))).toEqual([]);
	});

	it('is localized', () => {
		setLocale('zh');
		try {
			expect(describeAffectedPages(file(5, ['A']))).toEqual(['使用此文件的页面数：5', '示例：A', '另有 4 个']);
		} finally {
			setLocale('en');
		}
	});
});

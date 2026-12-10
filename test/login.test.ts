import { describe, expect, it, vi, type Mock } from 'vitest';
import { HubError } from '../src/api/errors';
import { buildLoginUrl, LoginFlow, type LoginDeps, type PendingLogin } from '../src/auth/login';
import { LOGIN_TTL_MS } from '../src/constants';
import { SessionGeneration } from '../src/auth/generation';

const PORTAL = 'https://cloud.picgo.app';

function setup(overrides: Partial<LoginDeps> = {}) {
	const store: { pending: PendingLogin | null; time: number } = { pending: null, time: 1_000_000 };
	const mocks = {
		loadPending: vi.fn(() => store.pending),
		savePending: vi.fn((pending: PendingLogin | null) => {
			store.pending = pending;
		}),
		openUrl: vi.fn<(url: string) => void>(),
		now: vi.fn(() => store.time),
		exchange: vi.fn((_code: string, _verifier: string) => Promise.resolve('tok')),
		saveToken: vi.fn<(token: string) => void>(),
		generation: new SessionGeneration(),
	};
	return { deps: mocks, store, flow: new LoginFlow({ ...mocks, ...overrides }) };
}

function openedUrl(deps: { openUrl: Mock<(url: string) => void> }): URL {
	return new URL(deps.openUrl.mock.calls[0]?.[0] as string);
}

describe('buildLoginUrl', () => {
	it('builds the portal login URL', () => {
		expect(buildLoginUrl(PORTAL, { callback: 'obsidian://picgo-auth', state: 's', challenge: 'c' })).toBe(
			'https://cloud.picgo.app/?callback=obsidian%3A%2F%2Fpicgo-auth&state=s&challenge=c&source=obsidian',
		);
	});
});

describe('LoginFlow.start', () => {
	it('saves a pending login and opens the app-callback URL', async () => {
		const { deps, store, flow } = setup();
		await flow.start('app', PORTAL);
		expect(store.pending).toMatchObject({ mode: 'app', expiresAt: store.time + LOGIN_TTL_MS });
		expect(store.pending?.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
		const url = openedUrl(deps);
		expect(url.origin).toBe(PORTAL);
		expect(url.searchParams.get('callback')).toBe('obsidian://picgo-auth');
		expect(url.searchParams.get('state')).toBe(store.pending?.state);
		expect(url.searchParams.get('source')).toBe('obsidian');
		expect(url.searchParams.get('challenge')).toMatch(/^[A-Za-z0-9_-]{43}$/);
	});

	it('uses the portal code page as callback for manual login', async () => {
		const { deps, store, flow } = setup();
		await flow.start('manual', PORTAL);
		expect(store.pending?.mode).toBe('manual');
		expect(openedUrl(deps).searchParams.get('callback')).toBe('https://cloud.picgo.app/login/code');
	});

	it('does not put the verifier in the URL', async () => {
		const { deps, store, flow } = setup();
		await flow.start('app', PORTAL);
		expect(deps.openUrl.mock.calls[0]?.[0]).not.toContain(store.pending?.verifier);
	});
});

describe('LoginFlow.handleCallback', () => {
	async function started(overrides: Partial<LoginDeps> = {}) {
		const ctx = setup(overrides);
		await ctx.flow.start('app', PORTAL);
		return { ...ctx, pending: ctx.store.pending as PendingLogin };
	}

	it('exchanges the code, saves the token and clears the pending login', async () => {
		const { deps, store, flow, pending } = await started();
		const result = await flow.handleCallback({ action: 'picgo-auth', code: 'k', state: pending.state });
		expect(result).toBe('ok');
		expect(deps.exchange).toHaveBeenCalledWith('k', pending.verifier);
		expect(deps.saveToken).toHaveBeenCalledWith('tok');
		expect(store.pending).toBeNull();
	});

	it('is one-shot: a replayed callback finds no pending login', async () => {
		const { deps, flow, pending } = await started();
		const params = { action: 'picgo-auth', code: 'k', state: pending.state };
		expect(await flow.handleCallback(params)).toBe('ok');
		expect(await flow.handleCallback(params)).toBe('no-pending');
		expect(deps.exchange).toHaveBeenCalledTimes(1);
	});

	it('clears the pending login before the exchange resolves', async () => {
		let release: (token: string) => void = () => undefined;
		const { store, flow, pending } = await started({
			exchange: () => new Promise<string>((resolve) => (release = resolve)),
		});
		const first = flow.handleCallback({ code: 'k', state: pending.state });
		expect(store.pending).toBeNull();
		expect(await flow.handleCallback({ code: 'k', state: pending.state })).toBe('no-pending');
		release('tok');
		expect(await first).toBe('ok');
	});

	it('reports no-pending when no login was started', async () => {
		const { deps, flow } = setup();
		expect(await flow.handleCallback({ code: 'k', state: 's' })).toBe('no-pending');
		expect(deps.exchange).not.toHaveBeenCalled();
	});

	it('rejects a different state and keeps the pending login', async () => {
		const { deps, store, flow, pending } = await started();
		expect(await flow.handleCallback({ code: 'k', state: 'other' })).toBe('state-mismatch');
		expect(deps.exchange).not.toHaveBeenCalled();
		expect(store.pending).toEqual(pending);
		expect(await flow.handleCallback({ code: 'k', state: pending.state })).toBe('ok');
	});

	it('treats a missing state as a mismatch and keeps the pending login', async () => {
		const { deps, store, flow, pending } = await started();
		expect(await flow.handleCallback({ code: 'k' })).toBe('state-mismatch');
		expect(deps.exchange).not.toHaveBeenCalled();
		expect(store.pending).toEqual(pending);
	});

	it('reports a missing code and keeps the pending login', async () => {
		const { deps, store, flow, pending } = await started();
		expect(await flow.handleCallback({ state: pending.state })).toBe('missing-code');
		expect(await flow.handleCallback({ state: pending.state, code: '' })).toBe('missing-code');
		expect(deps.exchange).not.toHaveBeenCalled();
		expect(store.pending).toEqual(pending);
	});

	it('expires after the TTL and clears the pending login', async () => {
		const { deps, store, flow, pending } = await started();
		store.time = pending.expiresAt + 1;
		expect(await flow.handleCallback({ code: 'k', state: pending.state })).toBe('expired');
		expect(store.pending).toBeNull();
		expect(deps.exchange).not.toHaveBeenCalled();
	});

	it('still accepts the callback exactly at expiresAt', async () => {
		const { store, flow, pending } = await started();
		store.time = pending.expiresAt;
		expect(await flow.handleCallback({ code: 'k', state: pending.state })).toBe('ok');
	});

	it('survives an Obsidian restart: a new LoginFlow reads the saved pending login', async () => {
		const { deps, pending } = await started();
		const restarted = new LoginFlow(deps);
		expect(await restarted.handleCallback({ code: 'k', state: pending.state })).toBe('ok');
		expect(deps.exchange).toHaveBeenCalledWith('k', pending.verifier);
	});

	it('clears the pending login and rethrows when the exchange fails', async () => {
		const failure = new HubError('http', 400, null, 'Invalid code');
		const { deps, store, flow, pending } = await started({ exchange: () => Promise.reject(failure) });
		await expect(flow.handleCallback({ code: 'k', state: pending.state })).rejects.toBe(failure);
		expect(store.pending).toBeNull();
		expect(deps.saveToken).not.toHaveBeenCalled();
	});
});

describe('LoginFlow.submitManualCode', () => {
	it('trims the code before exchanging it', async () => {
		const { deps, store, flow } = setup();
		await flow.start('manual', PORTAL);
		const verifier = store.pending?.verifier;
		expect(await flow.submitManualCode('  k  ')).toBe('ok');
		expect(deps.exchange).toHaveBeenCalledWith('k', verifier);
		expect(deps.saveToken).toHaveBeenCalledWith('tok');
		expect(store.pending).toBeNull();
	});

	it('reports an empty code and keeps the pending login', async () => {
		const { deps, store, flow } = setup();
		await flow.start('manual', PORTAL);
		const pending = store.pending;
		expect(await flow.submitManualCode('   ')).toBe('missing-code');
		expect(await flow.submitManualCode('')).toBe('missing-code');
		expect(deps.exchange).not.toHaveBeenCalled();
		expect(store.pending).toEqual(pending);
	});

	it('reports no-pending when no login was started', async () => {
		const { deps, flow } = setup();
		expect(await flow.submitManualCode('k')).toBe('no-pending');
		expect(deps.exchange).not.toHaveBeenCalled();
	});

	it('reports expired and clears the pending login', async () => {
		const { store, flow } = setup();
		await flow.start('manual', PORTAL);
		store.time += LOGIN_TTL_MS + 1;
		expect(await flow.submitManualCode('k')).toBe('expired');
		expect(store.pending).toBeNull();
	});

	it('clears the pending login and rethrows when the exchange fails', async () => {
		const failure = new HubError('network', 0, null, 'offline');
		const { store, flow } = setup({ exchange: () => Promise.reject(failure) });
		await flow.start('manual', PORTAL);
		await expect(flow.submitManualCode('k')).rejects.toBe(failure);
		expect(store.pending).toBeNull();
	});
});

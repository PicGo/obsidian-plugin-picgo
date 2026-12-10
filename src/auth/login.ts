import { AUTH_CALLBACK, LOGIN_TTL_MS, MANUAL_CODE_PATH } from '../constants';
import type { SessionGeneration } from './generation';
import { challengeFor, createState, createVerifier } from './pkce';

export type LoginMode = 'app' | 'manual';

export interface PendingLogin {
	state: string;
	verifier: string;
	mode: LoginMode;
	expiresAt: number;
}

export interface LoginDeps {
	/** Pending login of this device; must survive an Obsidian restart. */
	loadPending(): PendingLogin | null;
	savePending(pending: PendingLogin | null): void;
	openUrl(url: string): void;
	now(): number;
	exchange(code: string, verifier: string): Promise<string>;
	saveToken(token: string): void;
	/** Shared with sign-out and the environment switch: a login that started before one of them must not store anything. */
	generation: SessionGeneration;
}

export type CallbackResult = 'ok' | 'superseded' | 'no-pending' | 'expired' | 'state-mismatch' | 'missing-code';

export function buildLoginUrl(
	portalOrigin: string,
	params: { callback: string; state: string; challenge: string },
): string {
	const query = new URLSearchParams({
		callback: params.callback,
		state: params.state,
		challenge: params.challenge,
		source: 'obsidian',
	});
	return `${portalOrigin}/?${query.toString()}`;
}

export class LoginFlow {
	constructor(private readonly deps: LoginDeps) {}

	/** False when the session changed while the login was being prepared; nothing was saved or opened then. */
	async start(mode: LoginMode, portalOrigin: string): Promise<boolean> {
		const ticket = this.deps.generation.begin();
		const state = createState();
		const verifier = createVerifier();
		const challenge = await challengeFor(verifier);
		if (!ticket.isCurrent()) return false;
		const callback = mode === 'app' ? AUTH_CALLBACK : portalOrigin + MANUAL_CODE_PATH;
		this.deps.savePending({ state, verifier, mode, expiresAt: this.deps.now() + LOGIN_TTL_MS });
		this.deps.openUrl(buildLoginUrl(portalOrigin, { callback, state, challenge }));
		return true;
	}

	async handleCallback(params: Record<string, string>): Promise<CallbackResult> {
		const pending = this.loadLive();
		if (pending === 'no-pending' || pending === 'expired') return pending;
		if (params.state !== pending.state) return 'state-mismatch';
		return this.consume(pending, params.code);
	}

	async submitManualCode(code: string): Promise<Exclude<CallbackResult, 'state-mismatch'>> {
		const pending = this.loadLive();
		if (pending === 'no-pending' || pending === 'expired') return pending;
		const result = await this.consume(pending, code.trim());
		return result as Exclude<CallbackResult, 'state-mismatch'>;
	}

	/** Returns the pending login, or why there is none; an expired one is cleared. */
	private loadLive(): PendingLogin | 'no-pending' | 'expired' {
		const pending = this.deps.loadPending();
		if (pending === null) return 'no-pending';
		if (this.deps.now() > pending.expiresAt) {
			this.deps.savePending(null);
			return 'expired';
		}
		return pending;
	}

	/** Clears the pending login before exchanging, so a code can only be used once. */
	private async consume(pending: PendingLogin, code: string | undefined): Promise<CallbackResult> {
		if (code === undefined || code === '') return 'missing-code';
		const ticket = this.deps.generation.begin();
		this.deps.savePending(null);
		const token = await this.deps.exchange(code, pending.verifier);
		// The token belongs to the server this login was started against; it is useless (and unsafe) anywhere else.
		if (!ticket.isCurrent()) return 'superseded';
		this.deps.saveToken(token);
		this.deps.generation.invalidate();
		return 'ok';
	}
}

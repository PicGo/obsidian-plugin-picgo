import { AUTH_CALLBACK, LOGIN_TTL_MS, MANUAL_CODE_PATH } from '../constants';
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
}

export type CallbackResult = 'ok' | 'no-pending' | 'expired' | 'state-mismatch' | 'missing-code';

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

	async start(mode: LoginMode, portalOrigin: string): Promise<void> {
		const state = createState();
		const verifier = createVerifier();
		const challenge = await challengeFor(verifier);
		const callback = mode === 'app' ? AUTH_CALLBACK : portalOrigin + MANUAL_CODE_PATH;
		this.deps.savePending({ state, verifier, mode, expiresAt: this.deps.now() + LOGIN_TTL_MS });
		this.deps.openUrl(buildLoginUrl(portalOrigin, { callback, state, challenge }));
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
		this.deps.savePending(null);
		const token = await this.deps.exchange(code, pending.verifier);
		this.deps.saveToken(token);
		return 'ok';
	}
}

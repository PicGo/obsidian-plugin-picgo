import { HubError } from '../api/errors';
import type { SessionGeneration } from './generation';

export interface SignOutDeps {
	revoke(): Promise<void>;
	clearToken(): void;
}

export interface SignOutResult {
	/** The server accepted the revocation (or the token was already invalid). */
	revoked: boolean;
	/** The token was forgotten on this device; false when a newer login or environment switch won the race. */
	cleared: boolean;
}

/**
 * Revokes the token, then forgets it. Starting a sign-out invalidates logins that are still exchanging a code;
 * if anything changed the session while the revocation was in flight, the stored token is not this one any more
 * and stays.
 */
export async function signOutOnce(generation: SessionGeneration, deps: SignOutDeps): Promise<SignOutResult> {
	generation.invalidate();
	const ticket = generation.begin();
	let revoked = true;
	try {
		await deps.revoke();
	} catch (error) {
		// A 401 means the token was already invalid, which is what we wanted.
		revoked = error instanceof HubError && error.status === 401;
	}
	if (!ticket.isCurrent()) return { revoked, cleared: false };
	deps.clearToken();
	return { revoked, cleared: true };
}

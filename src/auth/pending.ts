import type { PendingLogin } from './login';

/** Checks what came back from device-local storage; anything malformed counts as "no login in progress". */
export function parsePendingLogin(value: unknown): PendingLogin | null {
	if (typeof value !== 'object' || value === null) return null;
	const record = value as Record<string, unknown>;
	const { state, verifier, mode, expiresAt } = record;
	if (typeof state !== 'string' || typeof verifier !== 'string') return null;
	if (mode !== 'app' && mode !== 'manual') return null;
	if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) return null;
	return { state, verifier, mode, expiresAt };
}

/** A manual login that can still be finished: the code box can be opened again against it. */
export function isResumableManualLogin(pending: PendingLogin | null, now: number): boolean {
	return pending !== null && pending.mode === 'manual' && now <= pending.expiresAt;
}

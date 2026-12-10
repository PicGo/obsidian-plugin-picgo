import { describe, expect, it } from 'vitest';
import { challengeFor, createState, createVerifier } from '../src/auth/pkce';

describe('pkce', () => {
	it('creates a 43 character base64url verifier', () => {
		expect(createVerifier()).toMatch(/^[A-Za-z0-9_-]{43}$/);
	});

	it('creates a different verifier every time', () => {
		expect(createVerifier()).not.toBe(createVerifier());
	});

	it('derives the S256 challenge (RFC 7636 appendix B)', async () => {
		expect(await challengeFor('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
			'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
		);
	});

	it('creates a UUID state', () => {
		expect(createState()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
	});
});

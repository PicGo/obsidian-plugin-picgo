function toBase64Url(bytes: Uint8Array): string {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 32 random bytes as base64url (43 characters, RFC 7636 section 4.1). */
export function createVerifier(): string {
	return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

/** S256 code challenge: base64url(SHA-256(verifier)) without padding. */
export async function challengeFor(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
	return toBase64Url(new Uint8Array(digest));
}

export function createState(): string {
	return crypto.randomUUID();
}

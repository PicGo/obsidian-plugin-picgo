import { TOKEN_SECRET_ID } from '../constants';

export interface SecretBackend {
	getSecret(id: string): string | null;
	setSecret(id: string, secret: string): void;
}

/** Keeps the device token in secret storage; the empty string means "no token". */
export class TokenStore {
	constructor(private readonly backend: SecretBackend) {}

	get(): string | null {
		const secret = this.backend.getSecret(TOKEN_SECRET_ID);
		return secret === null || secret === '' ? null : secret;
	}

	set(token: string): void {
		this.backend.setSecret(TOKEN_SECRET_ID, token);
	}

	clear(): void {
		this.backend.setSecret(TOKEN_SECRET_ID, '');
	}
}

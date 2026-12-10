export interface GenerationTicket {
	/** False once the session changed (environment switch, sign-out, a new token) after the ticket was taken. */
	isCurrent(): boolean;
}

/**
 * Counts changes of "which account on which server this device is signed in to". An async operation takes a
 * ticket when it starts and checks it before it stores or clears anything, so a result that belongs to an
 * older session is dropped instead of leaking into the current one.
 */
export class SessionGeneration {
	private value = 0;

	begin(): GenerationTicket {
		const taken = this.value;
		return { isCurrent: () => this.value === taken };
	}

	invalidate(): void {
		this.value += 1;
	}
}

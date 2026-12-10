/** Lets one task run at a time; `run` does nothing and returns false while another task is running. */
export class BusyGuard {
	private busy = false;

	get isBusy(): boolean {
		return this.busy;
	}

	async run(task: () => Promise<void>): Promise<boolean> {
		if (this.busy) return false;
		this.busy = true;
		try {
			await task();
		} finally {
			this.busy = false;
		}
		return true;
	}
}

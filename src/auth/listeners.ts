/**
 * A set of callbacks that may be called while they subscribe or unsubscribe themselves
 * (the settings tab re-renders from its own callback). `notify` calls the listeners that were
 * subscribed when it started, once each; listeners added during the round wait for the next one.
 */
export class ListenerSet {
	private readonly listeners = new Set<() => void>();

	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	notify(): void {
		for (const listener of [...this.listeners]) {
			if (this.listeners.has(listener)) listener();
		}
	}
}

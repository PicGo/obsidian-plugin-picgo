import { describe, expect, it } from 'vitest';
import { ListenerSet } from '../src/auth/listeners';
import { BusyGuard } from '../src/publish/busy';

describe('ListenerSet', () => {
	it('calls each listener once per notify', () => {
		const set = new ListenerSet();
		let calls = 0;
		set.subscribe(() => calls++);
		set.subscribe(() => calls++);
		set.notify();
		expect(calls).toBe(2);
	});

	it('does not loop when a listener unsubscribes and subscribes again from its own callback', () => {
		const set = new ListenerSet();
		let calls = 0;
		let stop: (() => void) | null = null;
		const render = (): void => {
			calls++;
			if (calls > 50) throw new Error('runaway listener loop');
			stop?.();
			stop = set.subscribe(render);
		};
		stop = set.subscribe(render);
		set.notify();
		expect(calls).toBe(1);
		set.notify();
		expect(calls).toBe(2);
	});

	it('skips a listener that was removed by an earlier listener in the same round', () => {
		const set = new ListenerSet();
		const calls: string[] = [];
		let stopSecond: () => void = () => undefined;
		set.subscribe(() => {
			calls.push('first');
			stopSecond();
		});
		stopSecond = set.subscribe(() => calls.push('second'));
		set.notify();
		expect(calls).toEqual(['first']);
	});

	it('stops calling a listener after it unsubscribes', () => {
		const set = new ListenerSet();
		let calls = 0;
		const stop = set.subscribe(() => calls++);
		stop();
		set.notify();
		expect(calls).toBe(0);
	});
});

describe('BusyGuard', () => {
	it('refuses a second task while the first runs and is idle afterwards', async () => {
		const guard = new BusyGuard();
		let release: () => void = () => undefined;
		const first = guard.run(
			() =>
				new Promise<void>((resolve) => {
					release = resolve;
				}),
		);
		expect(guard.isBusy).toBe(true);
		expect(await guard.run(() => Promise.resolve())).toBe(false);
		release();
		expect(await first).toBe(true);
		expect(guard.isBusy).toBe(false);
	});

	it('is idle again after a task throws', async () => {
		const guard = new BusyGuard();
		await expect(guard.run(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
		expect(guard.isBusy).toBe(false);
	});
});

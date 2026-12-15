import { afterEach, expect, it, vi } from 'vitest';
import { imageOptions, safeFolder } from '../src/images/options';
import { ClippingQueue, allowed, watch, intercept } from '../src/images/automation';
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});
it('does not intercept images pasted into existing comments or code', () => {
	const options = imageOptions({ paste: true, network: true });
	const text = '![x](https://e.com/x.png)';
	for (const [before, after] of [
		['%%\n', '\n%%'],
		['```md\n', '\n```'],
		['<!--', '-->'],
		['`', '`'],
	] as const) {
		expect(intercept(options, 'paste', 0, text, { before, after }), before).toBe(false);
		expect(intercept(options, 'paste', 1, '', { before, after }), before).toBe(false);
	}
});
it('nothing is enabled by a note alone', () => {
	const options = imageOptions(null);
	expect(intercept(options, 'paste', 1, '')).toBe(false);
	expect(watch(options, 'Clippings/x.md')).toBe(false);
	expect(allowed({ 'picgo-auto-upload': true })).toBe(true);
});
it('per-note opt outs apply even to pasted files', () => {
	for (const key of ['picgo-auto-upload', 'image-auto-upload-pro', 'image-auto-upload'])
		expect(allowed({ [key]: false })).toBe(false);
	expect(allowed({ 'picgo-auto-upload': false, 'image-auto-upload': true })).toBe(false);
	expect(allowed(null)).toBe(false);
});
it('mixed text and images require separate consent', () => {
	const options = imageOptions({ paste: true });
	expect(intercept(options, 'paste', 1, 'text')).toBe(false);
	expect(intercept(options, 'paste', 1, '')).toBe(true);
	expect(intercept({ ...options, mixed: true }, 'paste', 1, 'text')).toBe(true);
	expect(intercept(options, 'drop', 1, '')).toBe(false);
	expect(intercept({ ...options, network: true }, 'paste', 0, '![a](https://example.org/a.png)')).toBe(true);
	expect(intercept({ ...options, network: true }, 'paste', 0, '![[x.png]]')).toBe(false);
});
it('only watches the exact authorized folder and excludes temporary files', () => {
	const options = imageOptions({ network: true, clipper: true, temporary: 'Clippings/tmp' });
	expect(watch(options, 'Clippings/a/n.md')).toBe(true);
	for (const path of ['Clippings2/a.md', 'Clippings/a.png', 'Clippings/tmp/n.md', 'other/Clippings/f.md'])
		expect(watch(options, path)).toBe(false);
	for (const path of ['.obsidian', 'a/../b', '../b', '/root', 'c:\\windows', ''])
		expect(safeFolder(path)).toBe(false);
});
it('debounce, ignore own writes and dispose pending work', async () => {
	vi.useFakeTimers();
	vi.stubGlobal('window', { setTimeout, clearTimeout });
	const process = vi.fn(async (_path: string) => {});
	const queue = new ClippingQueue(process);
	queue.schedule('a', 1500);
	queue.schedule('a', 1500);
	await vi.advanceTimersByTimeAsync(1499);
	expect(process).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(1);
	expect(process).toHaveBeenCalledTimes(1);
	queue.written('a', 'updated');
	expect(queue.isOwn('a', 'updated')).toBe(true);
	expect(queue.isOwn('a', 'edited')).toBe(false);
	queue.schedule('a', 1500);
	queue.dispose();
	await vi.advanceTimersByTimeAsync(2000);
	expect(process).toHaveBeenCalledTimes(1);
});

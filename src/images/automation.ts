import { imageRefs } from './references';
import { safeFolder, type ImageOptions } from './options';

export function allowed(properties: unknown) {
	if (!properties || typeof properties !== 'object' || Array.isArray(properties)) return false;
	for (const key of ['picgo-auto-upload', 'image-auto-upload-pro', 'image-auto-upload']) {
		const flag = (properties as Record<string, unknown>)[key];
		if (typeof flag === 'boolean') return flag;
	}
	return true;
}
export function watch(options: ImageOptions, path: string) {
	return (
		options.clipper &&
		options.network &&
		safeFolder(options.folder) &&
		safeFolder(options.temporary) &&
		path.endsWith('.md') &&
		path.startsWith(`${options.folder}/`) &&
		!path.startsWith(`${options.temporary}/`)
	);
}
export function intercept(
	options: ImageOptions,
	event: 'drop' | 'paste',
	files: number,
	text: string,
	context?: { before: string; after: string },
) {
	if (!options[event]) return false;
	if (files && text && !options.mixed && event === 'paste') return false;
	if (!files && (event !== 'paste' || !options.network || !text.includes('!['))) return false;
	const candidate = files ? '![picgo](picgo.png)' : text;
	const refs = imageRefs(candidate).filter((r) => files || r.target.startsWith('https://'));
	if (!refs.length) return false;
	if (!context) return true;
	// Validate the insertion in the destination note too, not just in isolation.
	const all = imageRefs(context.before + candidate + context.after);
	const byStart = new Map(all.map((r) => [r.start, r.target]));
	return refs.every((r) => byStart.get(context.before.length + r.start) === r.target);
}

/** No startup scan. Coalesce per file, serialize across files, keep only a bounded set of writeback snapshots. */
export class ClippingQueue {
	private timers = new Map<string, number>();
	private own = new Map<string, string>();
	private chain = Promise.resolve();
	private closed = false;
	constructor(private process: (path: string) => Promise<void>) {}
	schedule(path: string, delay: number) {
		if (this.closed) return;
		window.clearTimeout(this.timers.get(path));
		this.timers.set(
			path,
			window.setTimeout(() => {
				this.timers.delete(path);
				this.chain = this.chain.then(async () => {
					if (!this.closed && !this.timers.has(path)) await this.process(path);
				});
			}, delay),
		);
	}
	written(path: string, text: string) {
		if (this.own.size >= 12) this.own.delete(this.own.keys().next().value!);
		this.own.set(path, text);
	}
	isOwn(path: string, text: string) {
		const same = this.own.get(path) === text;
		if (!same) this.own.delete(path);
		return same;
	}
	dispose() {
		this.closed = true;
		for (const handle of this.timers.values()) window.clearTimeout(handle);
		this.timers.clear();
		this.own.clear();
	}
}

import { applyToText } from './edits';
import { imageEdits, imageRefs, type ImageFormat } from './references';

export async function processImages(
	source: string,
	format: ImageFormat,
	allow: (target: string) => boolean,
	transfer: (target: string) => Promise<string>,
) {
	const refs = imageRefs(source);
	const targets = new Set(refs.map((r) => r.target));
	const urls = new Map<string, string>();
	let failed = 0,
		skipped = 0;
	for (const target of targets) {
		if (!allow(target)) {
			skipped++;
			continue;
		}
		try {
			urls.set(target, await transfer(target));
		} catch {
			failed++;
		}
	}
	const edits = imageEdits(refs, urls, format);
	return { text: applyToText(source, edits), edits, urls, failed, skipped };
}

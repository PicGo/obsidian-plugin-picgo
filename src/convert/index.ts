import {
	Stash,
	convertBlockMath,
	convertInlineMath,
	protectInlineCode,
	removeBlockIds,
	removeComments,
	unwrapHighlights,
	type StepContext,
	type TextStep,
} from './cleanup';
import { AssetRegistry } from './assets';
import { convertCalloutsStep } from './callouts';
import { convertEmbedsStep } from './embeds';
import { pageFrontmatter, pageTitle, stripFrontmatter } from './frontmatter';
import { convertLinksStep } from './links';
import { splitSegments } from './segments';
import type { ConvertInput, ConvertResult, DegradationKind } from './types';

/**
 * Steps every text segment goes through, in order. Inline code is already hidden behind placeholders
 * when they run, so they never see code spans. Fenced code blocks skip them entirely.
 * Callouts come right after comment removal (a commented-out callout is gone) and before embeds and
 * links, which then also see the callout body lines. Embeds (a commented-out embed must not register an
 * asset) hide what they write from the later steps, except the `[[note]]` of a note embed. The link step
 * turns that and every other note link into a page link or text, and hides what it writes.
 */
const TEXT_STEPS: TextStep[] = [
	removeComments,
	convertCalloutsStep,
	convertEmbedsStep,
	convertLinksStep,
	convertBlockMath,
	convertInlineMath,
	unwrapHighlights,
	removeBlockIds,
];

const SPECIAL_FENCES: Record<string, DegradationKind> = {
	mermaid: 'diagram',
	dataview: 'dataview',
	dataviewjs: 'dataview',
};

function convertTextSegment(text: string, base: Omit<StepContext, 'stash' | 'mapStashed'>): string {
	const stash = Stash.forText(text);
	// Without a free placeholder character nothing can be hidden safely; never let the segment through unprocessed.
	if (!stash) throw new Error('Cannot convert this note: too many private-use characters');
	const ctx: StepContext = {
		...base,
		stash: (value) => stash.put(value),
		mapStashed: (value, fn) => stash.map(value, fn),
	};
	let current = protectInlineCode(text, stash);
	for (const step of TEXT_STEPS) current = step(current, ctx);
	return stash.restore(current);
}

export function convertNote(input: ConvertInput): ConvertResult {
	const degradations: Partial<Record<DegradationKind, number>> = {};
	const count = (kind: DegradationKind) => {
		degradations[kind] = (degradations[kind] ?? 0) + 1;
	};

	const assets = new AssetRegistry();
	const base = { count, resolver: input.resolver, assets };
	const text = input.text.replace(/\r\n?/g, '\n');
	const lines: string[] = [];
	for (const segment of splitSegments(stripFrontmatter(text))) {
		if (segment.type === 'fence') {
			const kind = SPECIAL_FENCES[(segment.info.split(/\s/)[0] ?? '').toLowerCase()];
			if (kind) count(kind);
			lines.push(...segment.lines);
		} else {
			lines.push(...convertTextSegment(segment.lines.join('\n'), base).split('\n'));
		}
	}

	return {
		markdown: pageFrontmatter(input.properties) + lines.join('\n'),
		title: pageTitle(input.properties, input.fileBasename),
		assets: assets.list(),
		degradations,
	};
}

import {
	Stash,
	convertBlockMath,
	convertInlineMath,
	protectInlineCode,
	removeBlockIds,
	unwrapHighlights,
	type StepContext,
	type TextStep,
} from './cleanup';
import { AssetRegistry } from './assets';
import { convertCalloutsStep } from './callouts';
import { convertEmbedsStep } from './embeds';
import { pageFrontmatter, pageTitle, stripFrontmatter } from './frontmatter';
import { convertLinksStep } from './links';
import { normalizeLabel } from './inline-syntax';
import { splitSegments, type Segment } from './segments';
import type { ConvertInput, ConvertResult, DegradationKind } from './types';

/**
 * Steps every text segment goes through, in order. Comments are already gone (the segment splitter removes
 * them together with the code it recognises) and inline code is hidden behind placeholders, so the steps never
 * see either. Fenced code blocks skip them entirely, and so do fenced lines inside quotes and list items.
 * Callouts come first (a commented-out callout is gone) and before embeds and
 * links, which then also see the callout body lines. Embeds (a commented-out embed must not register an
 * asset) hide what they write from the later steps, except the `[[note]]` of a note embed. The link step
 * turns that and every other note link into a page link or text, and hides what it writes.
 */
const TEXT_STEPS: TextStep[] = [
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

function convertTextSegment(
	segment: Extract<Segment, { type: 'text' }>,
	base: Omit<StepContext, 'stash' | 'mapStashed'>,
): string {
	const stash = Stash.forText(segment.lines.join('\n'));
	// Without a free placeholder character nothing can be hidden safely; never let the segment through unprocessed.
	if (!stash) throw new Error('Cannot convert this note: too many private-use characters');
	const ctx: StepContext = {
		...base,
		stash: (value) => stash.put(value),
		mapStashed: (value, fn) => stash.map(value, fn),
	};
	// Code fenced inside a quote or a list item: the prefix stays, the content is hidden as it is.
	const lines = segment.lines.map((line, index) => {
		const prefix = segment.protectedLines?.get(index);
		if (prefix === undefined || line.length <= prefix) return line;
		return line.slice(0, prefix) + stash.putFixed(line.slice(prefix));
	});
	let current = protectInlineCode(lines.join('\n'), stash);
	for (const step of TEXT_STEPS) current = step(current, ctx);
	return stash.restore(current);
}

const REFERENCE_DEFINITION = /^ {0,3}\[((?:\\.|[^\]\\\n])+)\]:[ \t]*(<[^<>\n]*>|\S+)/;

/** `[label]: target` lines of the note, outside code; the first definition of a label wins. */
function collectReferences(segments: Segment[]): Map<string, string> {
	const references = new Map<string, string>();
	for (const segment of segments) {
		if (segment.type !== 'text') continue;
		segment.lines.forEach((line, index) => {
			if (segment.protectedLines?.has(index)) return;
			const match = REFERENCE_DEFINITION.exec(line);
			const label = match?.[1];
			if (label === undefined || label.startsWith('^')) return;
			const key = normalizeLabel(label);
			if (!references.has(key)) references.set(key, match?.[2] ?? '');
		});
	}
	return references;
}

export function convertNote(input: ConvertInput): ConvertResult {
	const degradations: Partial<Record<DegradationKind, number>> = {};
	const count = (kind: DegradationKind) => {
		degradations[kind] = (degradations[kind] ?? 0) + 1;
	};

	const assets = new AssetRegistry(input.nonce);
	const text = input.text.replace(/\r\n?/g, '\n');
	const segments = splitSegments(stripFrontmatter(text), () => count('commentRemoved'));
	const base = { count, resolver: input.resolver, assets, references: collectReferences(segments) };
	const lines: string[] = [];
	for (const segment of segments) {
		if (segment.type === 'fence') {
			const kind = SPECIAL_FENCES[(segment.info.split(/\s/)[0] ?? '').toLowerCase()];
			if (kind) count(kind);
			lines.push(...segment.lines);
		} else {
			lines.push(...convertTextSegment(segment, base).split('\n'));
		}
	}

	return {
		markdown: pageFrontmatter(input.properties) + lines.join('\n'),
		title: pageTitle(input.properties, input.fileBasename),
		assets: assets.list(),
		degradations,
	};
}

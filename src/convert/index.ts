import {
	Stash,
	convertBlockMath,
	convertInlineMath,
	protectInlineCode,
	removeBlockIds,
	stripTitleComments,
	unwrapHighlights,
	type StepContext,
	type TextStep,
} from './cleanup';
import { AssetRegistry } from './assets';
import { convertCalloutsStep } from './callouts';
import { convertEmbedsStep } from './embeds';
import { pageFrontmatter, pageTitle, stripFrontmatter } from './frontmatter';
import { pageLanguage, titleHeading } from './page-defaults';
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

type TextSegment = Extract<Segment, { type: 'text' }>;

function cleanReferenceTitle(
	segment: TextSegment, index: number, offset: number, count: StepContext['count'],
): { lines: string[]; end: number } | null {
	const line = segment.lines[index] ?? '';
	const tail = line.slice(offset);
	if (tail !== '' && !/^[ \t]/.test(tail)) return null;
	const continuation = /^[ \t]*$/.test(tail);
	const start = continuation ? index + 1 : index;
	const openingLine = continuation ? (segment.lines[start] ?? '') : line;
	const candidate = continuation ? openingLine : tail;
	const title = /^[ \t]*(["'(])/.exec(candidate);
	if (!title) return null;
	const open = (continuation ? 0 : offset) + title[0].length;
	const close = title[1] === '(' ? ')' : title[1];
	const parts: string[] = [];
	for (let end = start; end < segment.lines.length; end++) {
		const current = segment.lines[end] ?? '';
		if (segment.protectedLines?.has(end) || /^[ \t]*$/.test(current)) return null;
		const from = end === start ? open : 0;
		for (let column = from; column < current.length; column++) {
			const char = current[column];
			if (char === '\\') column++;
			else if (close === ')' && char === '(') return null;
			else if (char === close) {
				if (!/^[ \t]*$/.test(current.slice(column + 1))) return null;
				parts.push(current.slice(from, column));
				const original = parts.join('\n');
				const cleaned = stripTitleComments(original, count);
				if (cleaned === original) return null;
				const lines = (openingLine.slice(0, open) + cleaned + current.slice(column)).split('\n');
				if (continuation) lines.unshift(line);
				return { lines, end };
			}
		}
		parts.push(current.slice(from));
	}
	return null;
}

/** Collects `[label]: target` lines outside code and cleans HTTPS titles before inline code is stashed. */
function collectReferences(segments: Segment[], count: StepContext['count']): Map<string, string> {
	const references = new Map<string, string>();
	for (const segment of segments) {
		if (segment.type !== 'text') continue;
		const lines: string[] = [];
		const protectedLines = new Map<number, number>();
		for (let index = 0; index < segment.lines.length; index++) {
			const line = segment.lines[index] ?? '';
			const prefix = segment.protectedLines?.get(index);
			if (prefix !== undefined) protectedLines.set(lines.length, prefix);
			const match = prefix === undefined ? REFERENCE_DEFINITION.exec(line) : null;
			const label = match?.[1];
			if (match && label !== undefined && !label.startsWith('^')) {
				const key = normalizeLabel(label);
				const target = match[2] ?? '';
				if (!references.has(key)) references.set(key, target);
				if (/^<?https:\/\//i.test(target)) {
					const cleaned = cleanReferenceTitle(segment, index, match[0].length, count);
					if (cleaned) {
						for (const cleanedLine of cleaned.lines) lines.push(cleanedLine);
						index = cleaned.end;
						continue;
					}
				}
			}
			lines.push(line);
		}
		segment.lines = lines;
		segment.protectedLines = protectedLines;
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
	const unpublishedNotes: string[] = [];
	const unpublishedNote = (name: string) => {
		if (name && !unpublishedNotes.includes(name)) unpublishedNotes.push(name);
	};
	const base = { count, unpublishedNote, resolver: input.resolver, assets, references: collectReferences(segments, count) };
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

	const body = lines.join('\n');
	const title = pageTitle(input.properties, input.fileBasename);
	const defaults = input.pageDefaults;
	const properties = defaults
		? { ...input.properties, lang: pageLanguage(input.properties, body, defaults.obsidianLanguage) }
		: input.properties;
	return {
		markdown: pageFrontmatter(properties) + (defaults ? titleHeading(body, title) : '') + body,
		title,
		assets: assets.list(),
		degradations,
		unpublishedNotes,
	};
}

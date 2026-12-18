import type { AssetRegistry } from './assets';
import { findCodeSpans, isHeadingLine } from './inline-syntax';
import type { DegradationKind, LinkResolver } from './types';

/** What every text step can do besides returning new text. */
export interface StepContext {
	count(kind: DegradationKind): void;
	/** Name of a linked note that is not published, for the publish confirmation. */
	unpublishedNote(name: string): void;
	/** Shared by every segment of one note. */
	resolver: LinkResolver;
	/** One registry per note: a file used in several segments is registered once. */
	assets: AssetRegistry;
	/** Link reference definitions of the whole note: normalized label -> target as typed. */
	references: ReadonlyMap<string, string>;
	/** Hides `text` from every later step; it is put back verbatim when the segment is finished. */
	stash(text: string): string;
	/** Rewrites the content of the placeholders found in `text` (e.g. a code span that runs over several lines). */
	mapStashed(text: string, fn: (stashed: string) => string): string;
}

/** One transformation of a text segment (a run of lines between fenced code blocks). */
export type TextStep = (text: string, ctx: StepContext) => string;

export function stripTitleComments(title: string, count: StepContext['count']): string {
	return title.replace(/%%[\s\S]*?(?:%%|$)|<!--[\s\S]*?(?:-->|$)/g, () => {
		count('commentRemoved');
		return '';
	});
}

const PLACEHOLDER_MARKERS_FIRST = 0xe000;
const PLACEHOLDER_MARKERS_LAST = 0xf8ff;

/**
 * Placeholders are `<marker><index><marker>` where the marker is a private-use character that does not
 * occur in the segment, so user text can never be mistaken for a placeholder.
 */
export class Stash {
	private readonly items: string[] = [];
	/** Placeholders whose content `map` must leave alone. */
	private readonly fixed = new Set<number>();
	private readonly pattern: RegExp;

	private constructor(private readonly marker: string) {
		this.pattern = new RegExp(`${marker}(\\d+)${marker}`, 'g');
	}

	/** Returns null when every private-use character is already used by the text. */
	static forText(text: string): Stash | null {
		for (let code = PLACEHOLDER_MARKERS_FIRST; code <= PLACEHOLDER_MARKERS_LAST; code++) {
			const marker = String.fromCharCode(code);
			if (!text.includes(marker)) return new Stash(marker);
		}
		return null;
	}

	put(text: string): string {
		this.items.push(text);
		return `${this.marker}${this.items.length - 1}${this.marker}`;
	}

	/** Like `put`, but `map` never rewrites the content (code inside a quote or a list item). */
	putFixed(text: string): string {
		this.fixed.add(this.items.length);
		return this.put(text);
	}

	/** Replaces each placeholder in `text` by a new one holding `fn(original content)`. */
	map(text: string, fn: (stashed: string) => string): string {
		return text.replace(this.pattern, (match, index: string) =>
			this.fixed.has(Number(index)) ? match : this.put(fn(this.restore(this.items[Number(index)] ?? ''))),
		);
	}

	restore(text: string): string {
		return text.replace(this.pattern, (_match, index: string) => this.restore(this.items[Number(index)] ?? ''));
	}
}

/**
 * Replaces inline code spans (any backtick run length) by placeholders. A span never crosses a blank line
 * or a heading line.
 */
export function protectInlineCode(text: string, stash: Stash): string {
	const lines = text.split('\n');
	const out: string[] = [];
	let paragraph: string[] = [];
	const flush = () => {
		if (paragraph.length === 0) return;
		out.push(...protectCodeInParagraph(paragraph.join('\n'), stash).split('\n'));
		paragraph = [];
	};
	for (const line of lines) {
		if (/^[ \t]*$/.test(line) || isHeadingLine(line)) {
			flush();
			out.push(line);
		} else {
			paragraph.push(line);
		}
	}
	flush();
	return out.join('\n');
}

function protectCodeInParagraph(paragraph: string, stash: Stash): string {
	let out = '';
	let last = 0;
	for (const [start, end] of findCodeSpans(paragraph)) {
		out += paragraph.slice(last, start) + stash.put(paragraph.slice(start, end));
		last = end;
	}
	return out + paragraph.slice(last);
}

const BLOCK_MATH = /^([ \t]*)\$\$[ \t]*\n((?:(?!\$\$)[\s\S])*?)^[ \t]*\$\$[ \t]*$/gm;

/** A `$$` alone on its line up to the next `$$` alone on its line becomes a latex code block. */
export const convertBlockMath: TextStep = (text, ctx) =>
	text.replace(BLOCK_MATH, (_match, indent: string, content: string) => {
		ctx.count('math');
		const lines = content === '' ? [] : content.replace(/\n$/, '').split('\n');
		return ctx.stash([`${indent}\`\`\`latex`, ...lines, `${indent}\`\`\``].join('\n'));
	});

// `$$x$$` on one line, or `$x$`: no space inside the dollars, not a currency amount, one line.
// Group 1 stands in for a lookbehind (iOS < 16.4 has none): the math may not follow `\` or `$`.
const INLINE_MATH = /(^|[^\\$])(\$\$[^\s$](?:[^\n$]*?[^\s$\\])?\$\$|\$(?![\s$\d])[^\n$]*?[^\s\\$]\$(?!\d))/g;

export const convertInlineMath: TextStep = (text, ctx) =>
	text.replace(INLINE_MATH, (_match, before: string, math: string) => {
		ctx.count('math');
		return before + ctx.stash(`\`${math}\``);
	});

// The inner text may not contain `==`, so neighbouring highlights are matched one by one.
const HIGHLIGHT = /==([^=\s](?:(?:(?!==)[^\n])*?[^=\s])?)==/g;

export const unwrapHighlights: TextStep = (text, ctx) =>
	text.replace(HIGHLIGHT, (_match, inner: string) => {
		ctx.count('highlight');
		return inner;
	});

const BLOCK_ID = /^[A-Za-z0-9-]+$/;

function removeBlockIdFromLine(line: string): string {
	// Linear: trim from the right once, then look for the last `^` of the trimmed text.
	let end = line.length;
	while (end > 0 && (line[end - 1] === ' ' || line[end - 1] === '\t')) end--;
	const caret = line.lastIndexOf('^', end - 1);
	if (caret === -1 || !BLOCK_ID.test(line.slice(caret + 1, end))) return line;
	let start = caret;
	while (start > 0 && (line[start - 1] === ' ' || line[start - 1] === '\t')) start--;
	// A line holding only `^id` becomes empty; a trailing ` ^id` needs whitespace in front of it.
	if (start === 0) return '';
	return start < caret ? line.slice(0, start) : line;
}

/** Drops Obsidian block ids: a trailing ` ^id` (with its whitespace) and lines holding only `^id`. */
export const removeBlockIds: TextStep = (text) => text.split('\n').map(removeBlockIdFromLine).join('\n');

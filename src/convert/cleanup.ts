import type { AssetRegistry } from './assets';
import type { DegradationKind, LinkResolver } from './types';

/** What every text step can do besides returning new text. */
export interface StepContext {
	count(kind: DegradationKind): void;
	/** Shared by every segment of one note. */
	resolver: LinkResolver;
	/** One registry per note: a file used in several segments is registered once. */
	assets: AssetRegistry;
	/** Hides `text` from every later step; it is put back verbatim when the segment is finished. */
	stash(text: string): string;
	/** Rewrites the content of the placeholders found in `text` (e.g. a code span that runs over several lines). */
	mapStashed(text: string, fn: (stashed: string) => string): string;
}

/** One transformation of a text segment (a run of lines between fenced code blocks). */
export type TextStep = (text: string, ctx: StepContext) => string;

const PLACEHOLDER_MARKERS_FIRST = 0xe000;
const PLACEHOLDER_MARKERS_LAST = 0xf8ff;

/**
 * Placeholders are `<marker><index><marker>` where the marker is a private-use character that does not
 * occur in the segment, so user text can never be mistaken for a placeholder.
 */
export class Stash {
	private readonly items: string[] = [];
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

	/** Replaces each placeholder in `text` by a new one holding `fn(original content)`. */
	map(text: string, fn: (stashed: string) => string): string {
		return text.replace(this.pattern, (_match, index: string) => this.put(fn(this.restore(this.items[Number(index)] ?? ''))));
	}

	restore(text: string): string {
		return text.replace(this.pattern, (_match, index: string) => this.restore(this.items[Number(index)] ?? ''));
	}
}

/** Replaces inline code spans (any backtick run length, not crossing a blank line) by placeholders. */
export function protectInlineCode(text: string, stash: Stash): string {
	return text
		.split(/(\n[ \t]*\n)/)
		.map((part, index) => (index % 2 === 1 ? part : protectCodeInParagraph(part, stash)))
		.join('');
}

function backtickRunEnd(text: string, start: number): number {
	let end = start;
	while (text[end] === '`') end++;
	return end;
}

function protectCodeInParagraph(paragraph: string, stash: Stash): string {
	let out = '';
	let i = 0;
	while (i < paragraph.length) {
		const start = paragraph.indexOf('`', i);
		if (start === -1) {
			out += paragraph.slice(i);
			break;
		}
		out += paragraph.slice(i, start);
		if (start > 0 && paragraph[start - 1] === '\\') {
			out += '`';
			i = start + 1;
			continue;
		}
		const runEnd = backtickRunEnd(paragraph, start);
		const run = runEnd - start;
		let close = -1;
		let search = runEnd;
		while (search < paragraph.length) {
			const next = paragraph.indexOf('`', search);
			if (next === -1) break;
			const nextEnd = backtickRunEnd(paragraph, next);
			if (nextEnd - next === run) {
				close = next;
				break;
			}
			search = nextEnd;
		}
		if (close === -1) {
			out += paragraph.slice(start, runEnd);
			i = runEnd;
			continue;
		}
		out += stash.put(paragraph.slice(start, close + run));
		i = close + run;
	}
	return out;
}

const COMMENT = /%%[\s\S]*?(?:%%|$)|<!--[\s\S]*?(?:-->|$)/g;

/** Removes `%%…%%` and `<!-- … -->`; an unclosed one runs to the end of the segment. */
export const removeComments: TextStep = (text, ctx) =>
	text.replace(COMMENT, () => {
		ctx.count('commentRemoved');
		return '';
	});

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

const STANDALONE_BLOCK_ID = /^[ \t]*\^[A-Za-z0-9-]+[ \t]*$/gm;
const TRAILING_BLOCK_ID = /[ \t]+\^[A-Za-z0-9-]+[ \t]*$/gm;

/** Drops Obsidian block ids: a trailing ` ^id` (with its whitespace) and lines holding only `^id`. */
export const removeBlockIds: TextStep = (text) =>
	text.replace(STANDALONE_BLOCK_ID, '').replace(TRAILING_BLOCK_ID, '');

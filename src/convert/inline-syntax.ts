/** Escaped when an odd number of backslashes comes right before `index`. */
export function isEscapedAt(text: string, index: number): boolean {
	let backslashes = 0;
	while (text[index - 1 - backslashes] === '\\') backslashes++;
	return backslashes % 2 === 1;
}

export interface BracketPairs {
	/** For a `[` at index i: the index of its matching `]`, or -1. */
	close: Int32Array;
	/** For a `[` at index i: 1 when nothing bracket-like sits between it and its `]`. */
	simple: Uint8Array;
}

/** Matches the unescaped brackets of one line in a single pass (nested pairs are fine). */
export function bracketPairs(line: string): BracketPairs {
	const close = new Int32Array(line.length).fill(-1);
	const simple = new Uint8Array(line.length);
	const open: number[] = [];
	let previous = -1;
	for (let i = 0; i < line.length; i++) {
		const char = line[i];
		if (char === '\\') {
			i++;
		} else if (char === '[') {
			open.push(i);
			previous = i;
		} else if (char === ']') {
			const start = open.pop();
			if (start !== undefined) {
				close[start] = i;
				simple[start] = previous === start ? 1 : 0;
			}
			previous = i;
		}
	}
	return { close, simple };
}

function skipBlanks(line: string, from: number): number {
	let i = from;
	while (line[i] === ' ' || line[i] === '\t') i++;
	return i;
}

export interface InlineTarget {
	/** The target as typed: with its `<>` when it has them, without the title. */
	target: string;
	/** Everything between the parentheses. */
	inner: string;
	/** Bounds of the title text, excluding its delimiters, if present. */
	titleRange?: [start: number, end: number];
	/** Index after the closing parenthesis. */
	end: number;
}

/**
 * Reads `(target "title")` starting at the `(`. One pass without backtracking, so a long run of blanks
 * or parentheses cannot make it slow. Parentheses in the target must be balanced one level deep.
 */
export function parseInlineTarget(line: string, openParen: number): InlineTarget | null {
	let i = skipBlanks(line, openParen + 1);
	const start = i;
	if (line[i] === '<') {
		i++;
		while (i < line.length && line[i] !== '>') {
			if (line[i] === '<') return null;
			i += line[i] === '\\' ? 2 : 1;
		}
		if (line[i] !== '>') return null;
		i++;
	} else {
		let inParen = false;
		while (i < line.length) {
			const char = line[i];
			if (char === ' ' || char === '\t') break;
			if (char === '\\') {
				i += 2;
				continue;
			}
			if (char === '(') {
				if (inParen) return null;
				inParen = true;
			} else if (char === ')') {
				if (!inParen) break;
				inParen = false;
			}
			i++;
		}
		if (inParen) return null;
	}
	const target = line.slice(start, i);

	const afterTarget = skipBlanks(line, i);
	const quote = line[afterTarget];
	let titleRange: InlineTarget['titleRange'];
	if (afterTarget > i && (quote === '"' || quote === "'" || quote === '(')) {
		const closer = quote === '(' ? ')' : quote;
		const titleEnd = line.indexOf(closer, afterTarget + 1);
		if (titleEnd === -1) return null;
		titleRange = [afterTarget + 1, titleEnd];
		i = skipBlanks(line, titleEnd + 1);
	} else {
		i = afterTarget;
	}
	if (line[i] !== ')') return null;
	return { target, inner: line.slice(openParen + 1, i), titleRange, end: i + 1 };
}

/**
 * Percent-decodes a path segment by segment. A segment that does not decode, or whose decoded form would
 * hold a `/`, stays as typed.
 */
export function decodePath(path: string): string {
	return path
		.split('/')
		.map((segment) => {
			try {
				const decoded = decodeURIComponent(segment);
				return decoded.includes('/') ? segment : decoded;
			} catch {
				return segment;
			}
		})
		.join('/');
}

/** Inside a table cell Obsidian writes the pipe of `[[a|b]]` and `![[a|300]]` as `\|`. */
export function unescapePipes(text: string): string {
	return text.replace(/\\\|/g, '|');
}

/** Reference labels match without regard to case and whitespace runs. */
export function normalizeLabel(label: string): string {
	return label.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Inline code spans of one paragraph, built in one linear pass and queried from any offset. A backtick run
 * closes at the next run of exactly the same length. A backslash escapes the first backtick of a run only
 * when the run would open a span: backslash escapes do not work inside a code span, so a closing run is
 * matched by its raw length.
 */
export class CodeSpanIndex {
	private readonly starts: number[] = [];
	private readonly ends: number[] = [];
	/** For each run: the index of the run that closes the span it opens, or -1. */
	private readonly closer: Int32Array;
	/** For each run: the first run at or after it that opens a span, or -1. */
	private readonly opener: Int32Array;
	private readonly shortened: Uint8Array;

	constructor(text: string) {
		const escaped: boolean[] = [];
		let i = text.indexOf('`');
		while (i !== -1) {
			let end = i;
			while (text[end] === '`') end++;
			this.starts.push(i);
			this.ends.push(end);
			escaped.push(isEscapedAt(text, i));
			i = text.indexOf('`', end);
		}
		const count = this.starts.length;
		this.closer = new Int32Array(count).fill(-1);
		this.opener = new Int32Array(count + 1).fill(-1);
		this.shortened = new Uint8Array(count);
		// The next run of each length, looking forward from the run being visited.
		const latest = new Map<number, number>();
		for (let k = count - 1; k >= 0; k--) {
			const length = (this.ends[k] ?? 0) - (this.starts[k] ?? 0);
			const opens = escaped[k] === true ? length - 1 : length;
			if (escaped[k] === true) this.shortened[k] = 1;
			this.closer[k] = opens > 0 ? (latest.get(opens) ?? -1) : -1;
			latest.set(length, k);
			this.opener[k] = this.closer[k] !== -1 ? k : (this.opener[k + 1] ?? -1);
		}
	}

	/** The first span whose opening run starts at or after `from`, as `[start, end)`; null when there is none. */
	spanFrom(from: number): [number, number] | null {
		let low = 0;
		let high = this.starts.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			if ((this.starts[middle] ?? 0) < from) low = middle + 1;
			else high = middle;
		}
		const k = this.opener[low] ?? -1;
		if (k === -1) return null;
		return [(this.starts[k] ?? 0) + (this.shortened[k] ?? 0), this.ends[this.closer[k] ?? 0] ?? 0];
	}
}

/** Inline code spans of one paragraph as `[start, end)` pairs. */
export function findCodeSpans(text: string): [number, number][] {
	if (!text.includes('`')) return [];
	const index = new CodeSpanIndex(text);
	const spans: [number, number][] = [];
	for (let span = index.spanFrom(0); span; span = index.spanFrom(span[1])) spans.push(span);
	return spans;
}

const HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;

export function isHeadingLine(line: string): boolean {
	return HEADING.test(line);
}

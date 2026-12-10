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
	if (afterTarget > i && (quote === '"' || quote === "'" || quote === '(')) {
		const closer = quote === '(' ? ')' : quote;
		const titleEnd = line.indexOf(closer, afterTarget + 1);
		if (titleEnd === -1) return null;
		i = skipBlanks(line, titleEnd + 1);
	} else {
		i = afterTarget;
	}
	if (line[i] !== ')') return null;
	return { target, inner: line.slice(openParen + 1, i), end: i + 1 };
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
 * Inline code spans of one paragraph as `[start, end)` pairs. A backtick run closes at the next run of
 * exactly the same length; the scan is linear however many different run lengths there are.
 */
export function findCodeSpans(text: string): [number, number][] {
	let i = text.indexOf('`');
	if (i === -1) return [];
	const starts: number[] = [];
	const ends: number[] = [];
	while (i !== -1) {
		let end = i;
		while (text[end] === '`') end++;
		// A backslash escapes only the first backtick of a run.
		const start = isEscapedAt(text, i) ? i + 1 : i;
		if (end > start) {
			starts.push(start);
			ends.push(end);
		}
		i = text.indexOf('`', end);
	}
	const next = new Int32Array(starts.length).fill(-1);
	const latest = new Map<number, number>();
	for (let k = starts.length - 1; k >= 0; k--) {
		const length = (ends[k] ?? 0) - (starts[k] ?? 0);
		next[k] = latest.get(length) ?? -1;
		latest.set(length, k);
	}
	const spans: [number, number][] = [];
	for (let k = 0; k < starts.length; ) {
		const close = next[k] ?? -1;
		if (close === -1) {
			k++;
		} else {
			spans.push([starts[k] ?? 0, ends[close] ?? 0]);
			k = close + 1;
		}
	}
	return spans;
}

const HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;

export function isHeadingLine(line: string): boolean {
	return HEADING.test(line);
}

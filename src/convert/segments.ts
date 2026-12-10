import { CodeSpanIndex, isHeadingLine } from './inline-syntax';

/**
 * A fence segment is kept verbatim, including its opening and closing lines.
 * In a text segment `protectedLines` maps a line index to the length of its container prefix (`> `, list
 * indentation): the rest of such a line is fenced code inside a quote or a list item and must not be touched.
 */
export type Segment =
	| { type: 'text'; lines: string[]; protectedLines?: Map<number, number> }
	| { type: 'fence'; info: string; lines: string[] };

export const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
export const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

interface FenceOpen {
	char: string;
	length: number;
	info: string;
}

function fenceOpenOf(content: string): FenceOpen | null {
	const open = FENCE_OPEN.exec(content);
	const marker = open?.[1];
	if (!marker) return null;
	const info = (open?.[2] ?? '').trim();
	// A backtick fence cannot have a backtick in its info string.
	if (marker.startsWith('`') && info.includes('`')) return null;
	return { char: marker.charAt(0), length: marker.length, info };
}

function closesFence(content: string, fence: FenceOpen): boolean {
	const close = FENCE_CLOSE.exec(content)?.[1];
	return close !== undefined && close.startsWith(fence.char) && close.length >= fence.length;
}

const BLANK = /^[ \t]*$/;

/** Index after `levels` quote markers (`>` plus one optional blank), or null when the line has fewer. */
function quoteEnd(line: string, levels: number): number | null {
	let at = 0;
	while (at < 3 && line[at] === ' ') at++;
	for (let level = 0; level < levels; level++) {
		if (line[at] !== '>') return null;
		at++;
		if (line[at] === ' ' || line[at] === '\t') at++;
	}
	return at;
}

function quoteDepth(line: string): number {
	let depth = 0;
	while (quoteEnd(line, depth + 1) !== null) depth++;
	return depth;
}

interface CodeBlock {
	end: number;
	info: string;
	/** A fence at the top level; otherwise a fence inside a quote or a list item. */
	top: boolean;
	/** Container fences: the prefix length of each line from the opening one. */
	prefixes: number[];
}

function leadingWidth(line: string): { chars: number; width: number } {
	let chars = 0;
	let width = 0;
	while (line[chars] === ' ' || line[chars] === '\t') {
		width += line[chars] === '\t' ? 4 : 1;
		chars++;
	}
	return { chars, width };
}

const LIST_MARKER = /^(?:[-*+]|\d{1,9}[.)])( {1,4}|\t)(?=\S)/;

function isListItem(line: string): boolean {
	return LIST_MARKER.test(line.slice(leadingWidth(line).chars));
}

/** An ordered item may interrupt a paragraph only when it starts with 1; a bullet always may. */
function interruptsParagraph(line: string): boolean {
	const content = line.slice(leadingWidth(line).chars);
	if (!LIST_MARKER.test(content)) return false;
	return !/^\d/.test(content) || /^0*1[.)]/.test(content);
}

/** `markerAllowed` is false for a list marker that is only paragraph text (`2.` right after a paragraph line). */
function listFence(lines: string[], i: number, inList: boolean, markerAllowed: boolean): CodeBlock | null {
	const line = lines[i] ?? '';
	const lead = leadingWidth(line);
	let open: FenceOpen | null = null;
	let indent = lead.width;
	let firstPrefix = lead.chars;
	const marker = markerAllowed ? LIST_MARKER.exec(line.slice(lead.chars)) : null;
	if (marker) {
		firstPrefix = lead.chars + marker[0].length;
		open = fenceOpenOf(line.slice(firstPrefix));
		indent = lead.width + marker[0].length;
	} else if (inList && lead.width >= 4) {
		open = fenceOpenOf(line.slice(lead.chars));
	}
	if (!open) return null;

	const prefixes = [firstPrefix];
	let end = i;
	for (let j = i + 1; j < lines.length; j++) {
		const next = lines[j] ?? '';
		if (BLANK.test(next)) {
			prefixes.push(next.length);
			continue;
		}
		const nextLead = leadingWidth(next);
		if (nextLead.width < indent) break;
		const prefix = Math.min(nextLead.chars, indent);
		prefixes.push(prefix);
		end = j;
		if (nextLead.width - indent <= 3 && closesFence(next.slice(nextLead.chars), open)) break;
	}
	return { end, info: open.info, top: false, prefixes: prefixes.slice(0, end - i + 1) };
}

function quoteFence(lines: string[], i: number): CodeBlock | null {
	const line = lines[i] ?? '';
	const depth = quoteDepth(line);
	if (depth === 0) return null;
	const first = quoteEnd(line, depth) ?? 0;
	const open = fenceOpenOf(line.slice(first));
	if (!open) return null;

	const prefixes = [first];
	let end = i;
	for (let j = i + 1; j < lines.length; j++) {
		const next = lines[j] ?? '';
		const prefix = quoteEnd(next, depth);
		if (prefix === null) break;
		prefixes.push(prefix);
		end = j;
		if (closesFence(next.slice(prefix), open)) break;
	}
	return { end, info: open.info, top: false, prefixes };
}

function matchCodeBlock(lines: string[], i: number, inList: boolean, markerAllowed: boolean): CodeBlock | null {
	const line = lines[i] ?? '';
	const open = fenceOpenOf(line);
	if (open) {
		let end = lines.length - 1;
		for (let j = i + 1; j < lines.length; j++) {
			if (closesFence(lines[j] ?? '', open)) {
				end = j;
				break;
			}
		}
		return { end, info: open.info, top: true, prefixes: [] };
	}
	return quoteFence(lines, i) ?? listFence(lines, i, inList, markerAllowed);
}

/** Lines that end a paragraph for inline code purposes without being part of one. */
function startsFenceLine(line: string): boolean {
	return fenceOpenOf(line) !== null || (quoteDepth(line) > 0 && fenceOpenOf(line.slice(quoteEnd(line, quoteDepth(line)) ?? 0)) !== null);
}

/**
 * Splits a note body into text segments and fenced code blocks (``` and ~~~) and removes the comments
 * (`%%…%%`, `<!-- … -->`) of the text on the way. Comments and code are read in one pass, so a fence
 * inside a comment does not open code and a backtick inside a comment cannot hide the start of one.
 * A comment runs to its closing mark, or to the end of the note when it is never closed.
 * Fences inside quotes and list items stay in the text segment, their lines listed in `protectedLines`.
 */
export function splitSegments(body: string, onComment: () => void = () => undefined): Segment[] {
	const lines = body.split('\n');
	const lineStart: number[] = [];
	let offset = 0;
	for (const line of lines) {
		lineStart.push(offset);
		offset += line.length + 1;
	}

	const segments: Segment[] = [];
	let textLines: string[] = [];
	let protectedLines = new Map<number, number>();
	const flushText = () => {
		if (textLines.length === 0) return;
		const segment: Segment = { type: 'text', lines: textLines };
		if (protectedLines.size > 0) segment.protectedLines = protectedLines;
		segments.push(segment);
		textLines = [];
		protectedLines = new Map();
	};

	let current = '';
	let comment: string | null = null;
	let inList = false;
	// The previous line was paragraph text: only a bullet or an ordered item starting with 1 may then begin a list.
	let afterParagraph = false;
	// Code spans of the paragraph being read: an index over `body` from `regionOffset`, and the next span not
	// yet passed as absolute offsets into `body`.
	let spanIndex = new CodeSpanIndex('');
	let regionOffset = 0;
	let span: [number, number] | null = null;
	let regionEnd = 0;
	const seekSpan = (position: number) => {
		const found = spanIndex.spanFrom(position - regionOffset);
		span = found ? [found[0] + regionOffset, found[1] + regionOffset] : null;
	};

	const startRegion = (line: number, column: number) => {
		let end = line + 1;
		if (!BLANK.test(lines[line] ?? '') && !isHeadingLine(lines[line] ?? '')) {
			while (end < lines.length) {
				const next = lines[end] ?? '';
				if (BLANK.test(next) || isHeadingLine(next) || startsFenceLine(next)) break;
				end++;
			}
		}
		const from = (lineStart[line] ?? 0) + column;
		const to = (lineStart[end - 1] ?? 0) + (lines[end - 1] ?? '').length;
		spanIndex = new CodeSpanIndex(body.slice(from, to));
		regionOffset = from;
		seekSpan(from);
		regionEnd = end;
	};
	const spanAt = (position: number): [number, number] | null => {
		while (span && span[1] <= position) seekSpan(span[1]);
		return span && span[0] <= position ? span : null;
	};

	for (let i = 0; i < lines.length; i++) {
		const line = lines[i] ?? '';
		const base = lineStart[i] ?? 0;

		if (comment === null && !(i < regionEnd && spanAt(base))) {
			const markerAllowed = inList || !afterParagraph || interruptsParagraph(line);
			const block = matchCodeBlock(lines, i, inList, markerAllowed);
			if (block) {
				if (block.top) {
					flushText();
					segments.push({ type: 'fence', info: block.info, lines: lines.slice(i, block.end + 1) });
					inList = false;
					afterParagraph = false;
				} else {
					block.prefixes.forEach((prefix, k) => {
						protectedLines.set(textLines.length + k, prefix);
					});
					textLines.push(...lines.slice(i, block.end + 1));
				}
				i = block.end;
				afterParagraph = false;
				continue;
			}
			if (isListItem(line) && markerAllowed) inList = true;
			else if (!BLANK.test(line) && leadingWidth(line).width === 0) inList = false;
		}

		let column = 0;
		let percent = line.indexOf('%%');
		let html = line.indexOf('<!--');
		while (column < line.length) {
			if (comment !== null) {
				const at = line.indexOf(comment, column);
				if (at === -1) {
					column = line.length;
					break;
				}
				column = at + comment.length;
				comment = null;
				// Code spans are read again from here: none may start inside the comment. Past the end of the
				// paragraph a new one is read on the next pass.
				if (i < regionEnd) seekSpan(base + column);
				continue;
			}
			if (i >= regionEnd) startRegion(i, column);
			if (percent !== -1 && percent < column) percent = line.indexOf('%%', column);
			if (html !== -1 && html < column) html = line.indexOf('<!--', column);

			const inside = spanAt(base + column);
			if (inside) {
				const stop = Math.min(inside[1] - base, line.length);
				current += line.slice(column, stop);
				column = stop;
				continue;
			}
			const spanStart = span && span[0] - base < line.length ? span[0] - base : -1;
			const marks = [percent, html].filter((position) => position !== -1);
			const mark = marks.length > 0 ? Math.min(...marks) : -1;
			if (spanStart !== -1 && (mark === -1 || spanStart < mark)) {
				current += line.slice(column, spanStart);
				column = spanStart;
				continue;
			}
			if (mark === -1) {
				current += line.slice(column);
				column = line.length;
				break;
			}
			current += line.slice(column, mark);
			onComment();
			if (mark === percent) {
				comment = '%%';
				column = mark + 2;
			} else {
				comment = '-->';
				column = mark + 4;
			}
		}

		// A comment that runs over the end of the line takes the line break with it.
		if (comment === null) {
			textLines.push(current);
			afterParagraph = !BLANK.test(current) && !isHeadingLine(current);
			current = '';
		}
	}
	if (comment !== null) textLines.push(current);
	flushText();
	return segments;
}

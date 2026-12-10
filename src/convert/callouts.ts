import type { TextStep } from './cleanup';
import { FENCE_CLOSE, FENCE_OPEN } from './segments';
import type { DegradationKind } from './types';

type AlertType = 'note' | 'tip' | 'important' | 'warning' | 'caution';

/** The five types a page alert has; keys are lower case Obsidian callout types. */
export const CALLOUT_TYPE_MAP: Record<string, AlertType> = {
	note: 'note',
	info: 'note',
	todo: 'note',
	abstract: 'note',
	summary: 'note',
	tldr: 'note',
	quote: 'note',
	cite: 'note',
	example: 'note',
	tip: 'tip',
	hint: 'tip',
	success: 'tip',
	check: 'tip',
	done: 'tip',
	question: 'tip',
	help: 'tip',
	faq: 'tip',
	important: 'important',
	warning: 'warning',
	attention: 'warning',
	caution: 'caution',
	danger: 'caution',
	error: 'caution',
	failure: 'caution',
	fail: 'caution',
	missing: 'caution',
	bug: 'caution',
};

const QUOTE_PREFIX = /^ {0,3}(?:>[ \t]?)+/;
const ONE_LEVEL = /^ {0,3}>[ \t]?/;
// `[!type]`, an optional `-` / `+` (foldable), an optional title.
// Indented 4+ columns after `>` it is indented code, not a marker.
const MARKER = /^ {0,3}\[!([^\]\s]+)\]([+-])?(?:[ \t]+(.*))?$/;

function alertType(type: string): AlertType {
	const key = type.toLowerCase();
	return Object.prototype.hasOwnProperty.call(CALLOUT_TYPE_MAP, key) ? (CALLOUT_TYPE_MAP[key] ?? 'note') : 'note';
}

interface QuoteLine {
	depth: number;
	content: string;
}

function parseQuoteLine(line: string): QuoteLine | null {
	const prefix = QUOTE_PREFIX.exec(line)?.[0];
	if (prefix === undefined) return null;
	return { depth: prefix.split('>').length - 1, content: line.slice(prefix.length) };
}

/**
 * Removes the markers of callouts nested in a quote block (the title stays as a bold line) and counts them.
 * Lines inside a fenced code block are never read as markers.
 */
function removeNestedMarkers(block: string[], from: number, count: (kind: DegradationKind) => void): string[] {
	const out: string[] = [];
	let fence: { char: string; length: number } | null = null;
	let previousDepth = from === 0 ? 0 : 1;
	for (const line of block.slice(from)) {
		const parsed = parseQuoteLine(line);
		const content = parsed?.content ?? '';
		const depth = parsed?.depth ?? 0;
		const previous = previousDepth;
		previousDepth = depth;

		if (fence) {
			const close = FENCE_CLOSE.exec(content)?.[1];
			if (close?.startsWith(fence.char) && close.length >= fence.length) fence = null;
			out.push(line);
			continue;
		}
		const open = FENCE_OPEN.exec(content);
		const marker = open?.[1];
		if (marker && !(marker.startsWith('`') && (open?.[2] ?? '').includes('`'))) {
			fence = { char: marker.charAt(0), length: marker.length };
			out.push(line);
			continue;
		}

		const nested = depth >= 2 && depth > previous ? MARKER.exec(content) : null;
		if (!nested) {
			out.push(line);
			continue;
		}
		count('calloutNested');
		const title = (nested[3] ?? '').trim();
		if (title !== '') out.push(`${line.slice(0, line.length - content.length)}**${title}**`);
	}
	return out;
}

type MapStashed = (text: string, fn: (stashed: string) => string) => string;

function unquote(text: string): string {
	return text
		.split('\n')
		.map((line) => line.replace(ONE_LEVEL, ''))
		.join('\n');
}

function convertBlock(
	block: string[],
	out: string[],
	followedByText: boolean,
	count: (kind: DegradationKind) => void,
	mapStashed: MapStashed,
) {
	const first = parseQuoteLine(block[0] ?? '');
	const top = first?.depth === 1 ? MARKER.exec(first.content) : null;
	if (!top) {
		out.push(...removeNestedMarkers(block, 0, count));
		return;
	}

	const type = top[1] ?? 'note';
	const foldable = top[2] !== undefined;
	const title = (top[3] ?? '').trim();
	const body = removeNestedMarkers(block, 1, count);

	if (!foldable) {
		out.push(`> [!${alertType(type).toUpperCase()}]`);
		if (title !== '') out.push(`> **${title}**`);
		out.push(...body);
		return;
	}

	count('calloutFoldable');
	if ((out[out.length - 1] ?? '').trim() !== '') out.push('');
	out.push(`::: details ${title !== '' ? title : type.toLowerCase()}`);
	// A code span over several lines is one placeholder here; its inner lines carry their own `> `.
	out.push(...body.map((line) => mapStashed(line.replace(ONE_LEVEL, ''), unquote)));
	out.push(':::');
	if (followedByText) out.push('');
}

/**
 * Rewrites Obsidian callouts for the page: an ordinary callout becomes a GitHub alert (the page only has
 * five kinds and no titles, so the title becomes a bold first line), a foldable one becomes a `::: details`
 * block, and markers of callouts nested in a quote are removed (alerts only work at the top level).
 */
export function convertCallouts(
	lines: string[],
	count: (kind: DegradationKind) => void,
	mapStashed: MapStashed = (text) => text,
): string[] {
	const out: string[] = [];
	let i = 0;
	while (i < lines.length) {
		if (!parseQuoteLine(lines[i] ?? '')) {
			out.push(lines[i] ?? '');
			i++;
			continue;
		}
		let end = i;
		while (end < lines.length && parseQuoteLine(lines[end] ?? '')) end++;
		const next = lines[end];
		convertBlock(lines.slice(i, end), out, next !== undefined && next.trim() !== '', count, mapStashed);
		i = end;
	}
	return out;
}

export const convertCalloutsStep: TextStep = (text, ctx) => {
	if (!text.includes('>')) return text;
	return convertCallouts(
		text.split('\n'),
		(kind) => ctx.count(kind),
		(value, fn) => ctx.mapStashed(value, fn),
	).join('\n');
};

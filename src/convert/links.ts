import type { TextStep } from './cleanup';
import type { DegradationKind, LinkResolver } from './types';

export interface LinkContext {
	resolver: LinkResolver;
	count(kind: DegradationKind): void;
	/** Hides generated Markdown from later steps. Without it the text is returned as is. */
	stash?(text: string): string;
}

// `[[target|alias]]` (group 1) or `[text](target "title")` (groups 2 and 3).
const LINK =
	/\[\[([^[\]\n]+)\]\]|\[((?:\\.|[^[\]\\\n])*)\]\(\s*(<[^<>\n]*>|(?:[^()\s]|\([^()\s]*\))*)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g;
const EXTERNAL_URL = /^https?:\/\//i;
// A scheme (`mailto:`, `obsidian://`, ...) or a protocol-relative `//host`.
const OTHER_TARGET = /^(?:[a-z][a-z0-9+.-]*:(?!\s)|\/\/)/i;

function isEscaped(line: string, index: number): boolean {
	let backslashes = 0;
	while (line[index - 1 - backslashes] === '\\') backslashes++;
	return backslashes % 2 === 1;
}

function escapeBrackets(text: string): string {
	return text.replace(/[[\]]/g, '\\$&');
}

function safeDecodeUri(text: string): string {
	try {
		return decodeURI(text);
	} catch {
		return text;
	}
}

/** Keeps the URL from ending the link early: whitespace, parentheses, angle brackets, quotes, backslashes, controls. */
function encodeHref(url: string): string {
	return url.replace(/[\s()<>"\\\p{Cc}]/gu, (char) =>
		char.charCodeAt(0) < 128 ? `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}` : encodeURIComponent(char),
	);
}

function publishedUrl(linkpath: string, resolver: LinkResolver): string | null {
	const url = resolver.note(linkpath)?.publishedUrl ?? null;
	return url !== null && EXTERNAL_URL.test(url) ? url : null;
}

/** `[[path#sub|alias]]`; the table form `[[path\|alias]]` reads like `[[path|alias]]`. */
function convertWikilink(inner: string, ctx: LinkContext, stash: (text: string) => string): string {
	const text = inner.replace(/\\\|/g, '|');
	const bar = text.indexOf('|');
	const target = (bar === -1 ? text : text.slice(0, bar)).trim();
	const alias = bar === -1 ? '' : text.slice(bar + 1).trim();
	const hash = target.indexOf('#');
	const path = (hash === -1 ? target : target.slice(0, hash)).trim();

	if (path === '') {
		// A link inside this note has no page address of its own.
		ctx.count('unpublishedLink');
		const heading = (hash === -1 ? '' : target.slice(hash + 1)).replace(/^\^/, '').split('#').join(' > ').trim();
		return stash(alias !== '' ? alias : heading !== '' ? heading : inner);
	}

	const display = alias !== '' ? alias : path.replace(/\.md$/i, '');
	const url = publishedUrl(path, ctx.resolver);
	if (url === null) {
		ctx.count('unpublishedLink');
		return stash(display);
	}
	return stash(`[${escapeBrackets(display)}](${encodeHref(url)})`);
}

/** `[text](target)`; null leaves the link as it is. */
function convertMarkdownLink(text: string, rawTarget: string, ctx: LinkContext, stash: (text: string) => string): string | null {
	const target = rawTarget.startsWith('<') ? rawTarget.slice(1, -1).trim() : rawTarget;
	if (target.startsWith('#') || EXTERNAL_URL.test(target)) return null;
	if (target === '' || OTHER_TARGET.test(target)) {
		ctx.count('otherProtocolLink');
		return text;
	}

	const hash = target.indexOf('#');
	const path = hash === -1 ? target : target.slice(0, hash);
	if (!/\.md$/i.test(path)) {
		// Not a note: the page has nothing to open.
		ctx.count('otherProtocolLink');
		return text;
	}
	const url = publishedUrl(safeDecodeUri(path), ctx.resolver);
	if (url === null) {
		ctx.count('unpublishedLink');
		return text;
	}
	// Only the address is hidden: the link text is ordinary Markdown for the later steps.
	return `[${text}](${stash(encodeHref(url))})`;
}

/**
 * Converts the note links of one line: `[[note]]`, `[[note#heading|alias]]` and `[text](note.md)`
 * become page links when the note is published and plain text otherwise; links with other targets
 * lose their address. `http(s)` links and `#anchor` links stay as they are.
 */
export function convertLinks(line: string, ctx: LinkContext): string {
	if (!line.includes('[')) return line;
	const stash = (text: string) => ctx.stash?.(text) ?? text;

	let out = '';
	let last = 0;
	for (const match of line.matchAll(LINK)) {
		const start = match.index ?? 0;
		// `\[[x]]` is escaped; `![[x]]` and `![x](y)` that survived the embed step are escaped embeds.
		if (line[start - 1] === '!' || isEscaped(line, start)) continue;
		const replacement =
			match[1] !== undefined
				? convertWikilink(match[1], ctx, stash)
				: convertMarkdownLink(match[2] ?? '', match[3] ?? '', ctx, stash);
		if (replacement === null) continue;
		out += line.slice(last, start) + replacement;
		last = start + match[0].length;
	}
	return out + line.slice(last);
}

export const convertLinksStep: TextStep = (text, ctx) =>
	text
		.split('\n')
		.map((line) => convertLinks(line, ctx))
		.join('\n');

import type { TextStep } from './cleanup';
import { bracketPairs, decodePath, isEscapedAt, parseInlineTarget, unescapePipes } from './inline-syntax';
import type { DegradationKind, LinkResolver } from './types';

export interface LinkContext {
	resolver: LinkResolver;
	count(kind: DegradationKind): void;
	/** Records the name of a linked note that is not published (`unpublishedLink`), as typed, without `.md`. */
	unpublishedNote?(name: string): void;
	/** Hides generated Markdown from later steps. Without it the text is returned as is. */
	stash?(text: string): string;
}

const WIKILINK = /\[\[([^[\]\n]+)\]\]/y;
const EXTERNAL_URL = /^https?:\/\//i;
// A scheme (`mailto:`, `obsidian://`, ...) or a protocol-relative `//host`.
const OTHER_TARGET = /^(?:[a-z][a-z0-9+.-]*:(?!\s)|\/\/)/i;

function escapeBrackets(text: string): string {
	return text.replace(/[[\]]/g, '\\$&');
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
	const text = unescapePipes(inner);
	const bar = text.indexOf('|');
	const target = (bar === -1 ? text : text.slice(0, bar)).trim();
	const alias = bar === -1 ? '' : text.slice(bar + 1).trim();
	const hash = target.indexOf('#');
	const path = (hash === -1 ? target : target.slice(0, hash)).trim();

	if (path === '') {
		// A link inside this note has no page address of its own.
		ctx.count('headingLink');
		const heading = (hash === -1 ? '' : target.slice(hash + 1)).replace(/^\^/, '').split('#').join(' > ').trim();
		return stash(alias !== '' ? alias : heading !== '' ? heading : inner);
	}

	const display = alias !== '' ? alias : path.replace(/\.md$/i, '');
	const url = publishedUrl(path, ctx.resolver);
	if (url === null) {
		ctx.count('unpublishedLink');
		ctx.unpublishedNote?.(path.replace(/\.md$/i, ''));
		return stash(display);
	}
	return stash(`[${escapeBrackets(display)}](${encodeHref(url)})`);
}

/** `[text](target)`; null leaves the link as it is. */
function convertMarkdownLink(text: string, rawTarget: string, ctx: LinkContext, stash: (text: string) => string): string | null {
	const target = rawTarget.startsWith('<') ? rawTarget.slice(1, -1).trim() : rawTarget;
	if (target.startsWith('#')) return null;
	if (EXTERNAL_URL.test(target)) {
		// The address is hidden from the later steps (`==`, `$`); the link text is not.
		return `[${text}](${stash(rawTarget)})`;
	}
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
	const url = publishedUrl(decodePath(path), ctx.resolver);
	if (url === null) {
		ctx.count('unpublishedLink');
		ctx.unpublishedNote?.(decodePath(path).replace(/\.md$/i, ''));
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
	const pairs = bracketPairs(line);

	let out = '';
	let last = 0;
	let from = line.indexOf('[');
	while (from !== -1) {
		let end = -1;
		let replacement: string | null = null;
		// `\[[x]]` is escaped; `![[x]]` and `![x](y)` that survived the embed step are escaped embeds.
		if (line[from - 1] !== '!' && !isEscapedAt(line, from)) {
			if (line[from + 1] === '[') {
				WIKILINK.lastIndex = from;
				const wiki = WIKILINK.exec(line);
				if (wiki) {
					end = from + wiki[0].length;
					replacement = convertWikilink(wiki[1] ?? '', ctx, stash);
				}
			}
			const close = pairs.close[from] ?? -1;
			if (end === -1 && close !== -1 && line[close + 1] === '(') {
				const parsed = parseInlineTarget(line, close + 1);
				if (parsed) {
					end = parsed.end;
					replacement = convertMarkdownLink(line.slice(from + 1, close), parsed.target, ctx, stash);
				}
			}
		}
		if (end !== -1 && replacement !== null) {
			out += line.slice(last, from) + replacement;
			last = end;
			from = line.indexOf('[', end);
		} else {
			from = line.indexOf('[', from + 1);
		}
	}
	return out + line.slice(last);
}

export const convertLinksStep: TextStep = (text, ctx) =>
	text
		.split('\n')
		.map((line) => convertLinks(line, ctx))
		.join('\n');

import type { AssetRegistry } from './assets';
import type { StepContext, TextStep } from './cleanup';
import { bracketPairs, decodePath, isEscapedAt, normalizeLabel, parseInlineTarget, unescapePipes, type InlineTarget } from './inline-syntax';
import { assetKind } from './media-types';
import type { DegradationKind, LinkResolver, ResolvedFile } from './types';

export interface EmbedContext {
	resolver: LinkResolver;
	assets: AssetRegistry;
	count(kind: DegradationKind): void;
	/** Hides generated Markdown from later steps. Without it the text is returned as is. */
	stash?(text: string): string;
	mapStashed?: StepContext['mapStashed'];
	/** Link reference definitions of the note (normalized label -> target as typed), for `![alt][ref]`. */
	references?: ReadonlyMap<string, string>;
}

export interface EmbedLine {
	line: string;
	/** Audio and video links taken out of the line; the caller puts them after the current paragraph. */
	trailing: string[];
	/** The whole line was one audio or video embed and is now just its link. */
	standalone: boolean;
}

const WIKI_EMBED = /!\[\[([^[\]\n]+)\]\]/y;
const SIZE = /^\d+(?:x\d+)?$/;
const HTTPS_URL = /^https:\/\//i;
const HTTP_URL = /^http:\/\//i;
const OTHER_TARGET = /^(?:[a-z][a-z0-9+.-]*:|\/)/i;

interface Outcome {
	text: string;
	media: boolean;
}

function escapeBrackets(text: string): string {
	return text.replace(/[[\]]/g, '\\$&');
}

function baseName(path: string): string {
	return path.slice(path.lastIndexOf('/') + 1);
}

/** Obsidian splits `#subpath` off a link; a file whose own name holds a `#` is tried whole first. */
function lookupFile(resolver: LinkResolver, target: string): ResolvedFile | null {
	const whole = resolver.file(target);
	if (whole) return whole;
	const hash = target.indexOf('#');
	return hash > 0 ? resolver.file(target.slice(0, hash).trim()) : null;
}

function missingName(target: string): string {
	const hash = target.indexOf('#');
	const withoutSubpath = hash > 0 ? target.slice(0, hash) : target;
	return baseName(withoutSubpath.trim()) || target || 'image';
}

function describeFile(
	file: ResolvedFile,
	size: boolean,
	noteText: () => string,
	ctx: EmbedContext,
	stash: (text: string) => string,
): Outcome {
	const kind = assetKind(file.extension);
	if (kind) {
		const href = ctx.assets.add(file, kind).placeholder;
		const name = escapeBrackets(file.name);
		if (kind === 'image') {
			if (size) ctx.count('imageSize');
			return { text: stash(`![${name}](${href})`), media: false };
		}
		return { text: stash(`[${name}](${href})`), media: true };
	}
	if (file.extension === 'md') {
		ctx.count('noteEmbed');
		// Left as a plain wikilink; the link step decides what it becomes.
		return { text: noteText(), media: false };
	}
	ctx.count('unsupportedEmbed');
	return { text: stash(file.name), media: false };
}

function convertWikiEmbed(inner: string, ctx: EmbedContext, stash: (text: string) => string): Outcome {
	const [rawTarget = '', ...options] = unescapePipes(inner).split('|');
	const target = rawTarget.trim();
	const file = lookupFile(ctx.resolver, target);
	if (!file) {
		ctx.count('missingEmbed');
		return { text: stash(missingName(target)), media: false };
	}
	return describeFile(file, options.some((part) => SIZE.test(part.trim())), () => `[[${inner}]]`, ctx, stash);
}

function stripImageTitleComments(title: string, ctx: EmbedContext): string {
	return title.replace(/%%[\s\S]*?(?:%%|$)|<!--[\s\S]*?(?:-->|$)/g, () => {
		ctx.count('commentRemoved');
		return '';
	});
}

function convertImageEmbed(
	match: EmbedMatch,
	line: string,
	ctx: EmbedContext,
	stash: (text: string) => string,
): Outcome {
	const rawTarget = match.target ?? '';
	const alt = match.alt ?? '';
	const target = rawTarget.startsWith('<') ? rawTarget.slice(1, -1).trim() : rawTarget;
	if (HTTPS_URL.test(target)) {
		if (!match.titleRange) return { text: stash(line.slice(match.start, match.end)), media: false };
		const [start, end] = match.titleRange;
		const title = line.slice(start, end);
		const stripComments = (restored: string) => stripImageTitleComments(restored, ctx);
		// Restore the whole title as one unit: a comment can cross the code spans stashed inside it.
		const cleaned = ctx.stash && ctx.mapStashed ? ctx.mapStashed(ctx.stash(title), stripComments) : stripComments(title);
		return { text: stash(line.slice(match.start, start) + cleaned + line.slice(end, match.end)), media: false };
	}

	const altParts = alt.split('|');
	if (HTTP_URL.test(target)) {
		const text = altParts.filter((part) => !SIZE.test(part.trim())).join('|').trim() || target;
		const href = inlineForm(target);
		return { text: stash(href === null ? text : `[${text}](${href})`), media: false };
	}

	const decoded = decodePath(target);
	const file = OTHER_TARGET.test(target) ? null : lookupFile(ctx.resolver, decoded);
	if (!file) {
		ctx.count('missingEmbed');
		// A data: URL can be huge, so it never becomes the visible text.
		return { text: stash(target.toLowerCase().startsWith('data:') ? 'image' : missingName(decoded)), media: false };
	}
	const size = altParts.some((part) => SIZE.test(part.trim()));
	return describeFile(file, size, () => `[[${decoded.replace(/\.md$/i, '')}]]`, ctx, stash);
}

interface EmbedMatch {
	start: number;
	end: number;
	/** Wikilink embed: the text between the brackets. */
	wiki?: string;
	/** Markdown image: alt text and the target as typed (without title). */
	alt?: string;
	target?: string;
	titleRange?: InlineTarget['titleRange'];
}

/** Wraps a target from a reference definition so it can stand inside `( )`; null when it cannot. */
function inlineForm(target: string): string | null {
	if (!/[()\s<>]/.test(target)) return target;
	return /[<>\n]/.test(target) ? null : `<${target}>`;
}

/** Finds the embeds of a line in one left-to-right pass: `![[x]]`, `![alt](x)`, `![alt][ref]`, `![ref][]`, `![ref]`. */
function findEmbeds(line: string, references: ReadonlyMap<string, string>): EmbedMatch[] {
	const matches: EmbedMatch[] = [];
	let pairs: ReturnType<typeof bracketPairs> | null = null;
	let from = line.indexOf('![');
	while (from !== -1) {
		let next = from + 2;
		if (!isEscapedAt(line, from)) {
			if (line[from + 2] === '[') {
				WIKI_EMBED.lastIndex = from;
				const wiki = WIKI_EMBED.exec(line);
				if (wiki) {
					matches.push({ start: from, end: from + wiki[0].length, wiki: wiki[1] ?? '' });
					next = from + wiki[0].length;
				}
			} else {
				pairs ??= bracketPairs(line);
				const close = pairs.close[from + 1] ?? -1;
				if (close !== -1) {
					const alt = line.slice(from + 2, close);
					const after = line[close + 1];
					if (after === '(') {
						const parsed = parseInlineTarget(line, close + 1);
						if (parsed) {
							matches.push({ start: from, end: parsed.end, alt, target: parsed.target, titleRange: parsed.titleRange });
							next = parsed.end;
						}
					} else {
						// Full `![alt][ref]`, collapsed `![ref][]` or shortcut `![ref]`.
						let end = close + 1;
						let label = alt;
						if (after === '[') {
							const refClose = pairs.close[close + 1] ?? -1;
							if (refClose !== -1 && pairs.simple[close + 1] === 1) {
								end = refClose + 1;
								const written = line.slice(close + 2, refClose);
								if (written.trim() !== '') label = written;
							}
						}
						const definition = references.get(normalizeLabel(label));
						if (definition !== undefined) {
							matches.push({ start: from, end, alt, target: definition });
							next = end;
						}
					}
				}
			}
		}
		from = line.indexOf('![', next);
	}
	return matches;
}

function convertMatch(match: EmbedMatch, line: string, ctx: EmbedContext, stash: (text: string) => string): Outcome {
	if (match.wiki !== undefined) return convertWikiEmbed(match.wiki, ctx, stash);
	return convertImageEmbed(match, line, ctx, stash);
}

/**
 * Converts the embeds of one line: local images become images with pending URLs, audio and video become links
 * that must stand alone in a paragraph, everything else degrades to text.
 */
export function convertEmbeds(line: string, ctx: EmbedContext): EmbedLine {
	const stash = (text: string) => ctx.stash?.(text) ?? text;
	const matches = findEmbeds(line, ctx.references ?? new Map());
	const first = matches[0];
	const standalone = matches.length === 1 && first !== undefined && line.trim() === line.slice(first.start, first.end);

	let out = '';
	let last = 0;
	const trailing: string[] = [];
	for (const match of matches) {
		const outcome = convertMatch(match, line, ctx, stash);
		if (outcome.media && standalone) return { line: outcome.text, trailing: [], standalone: true };
		out += line.slice(last, match.start);
		last = match.end;
		if (outcome.media) {
			trailing.push(outcome.text);
			ctx.count('mediaSplit');
		} else {
			out += outcome.text;
		}
	}
	return { line: out + line.slice(last), trailing, standalone: false };
}

/**
 * Text step. Audio and video links are written as paragraphs of their own: in place when they were
 * alone on their line, otherwise after the paragraph they were taken from.
 */
export const convertEmbedsStep: TextStep = (text, ctx: StepContext) => {
	if (!text.includes('![')) return text;

	const out: string[] = [];
	let pending: string[] = [];
	let afterStandalone = false;
	const endsBlank = () => (out[out.length - 1] ?? '').trim() === '';
	const flush = () => {
		for (const link of pending) {
			if (!endsBlank()) out.push('');
			out.push(link);
		}
		pending = [];
	};

	for (const raw of text.split('\n')) {
		const converted = convertEmbeds(raw, ctx);
		if (converted.standalone) {
			flush();
			if (!endsBlank()) out.push('');
			out.push(converted.line);
			afterStandalone = true;
			continue;
		}
		pending.push(...converted.trailing);
		if (converted.line.trim() === '') {
			flush();
			afterStandalone = false;
		} else if (afterStandalone) {
			out.push('');
			afterStandalone = false;
		}
		out.push(converted.line);
	}
	flush();
	return out.join('\n');
};

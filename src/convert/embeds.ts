import { markdownHref, type AssetRegistry } from './assets';
import type { StepContext, TextStep } from './cleanup';
import { assetKind } from './media-types';
import type { DegradationKind, LinkResolver, ResolvedFile } from './types';

export interface EmbedContext {
	resolver: LinkResolver;
	assets: AssetRegistry;
	count(kind: DegradationKind): void;
	/** Hides generated Markdown from later steps. Without it the text is returned as is. */
	stash?(text: string): string;
}

export interface EmbedLine {
	line: string;
	/** Audio and video links taken out of the line; the caller puts them after the current paragraph. */
	trailing: string[];
	/** The whole line was one audio or video embed and is now just its link. */
	standalone: boolean;
}

// `![[target|size or alias]]` (group 1) or `![alt](target "title")` (groups 2 and 3).
const EMBED =
	/!\[\[([^[\]\n]+)\]\]|!\[((?:\\.|[^[\]\\\n])*)\]\(\s*(<[^<>\n]*>|(?:[^()\s]|\([^()\s]*\))*)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g;
const SIZE = /^\d+(?:x\d+)?$/;
const EXTERNAL_URL = /^https?:\/\//i;
const OTHER_TARGET = /^(?:[a-z][a-z0-9+.-]*:|\/)/i;

interface Outcome {
	text: string;
	media: boolean;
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
		const href = markdownHref(ctx.assets.add(file, kind).path);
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
	const [rawTarget = '', ...options] = inner.split('|');
	const target = rawTarget.trim();
	const file = lookupFile(ctx.resolver, target);
	if (!file) {
		ctx.count('missingEmbed');
		return { text: stash(missingName(target)), media: false };
	}
	return describeFile(file, options.some((part) => SIZE.test(part.trim())), () => `[[${inner}]]`, ctx, stash);
}

function convertImageEmbed(alt: string, rawTarget: string, ctx: EmbedContext, stash: (text: string) => string): Outcome {
	const target = rawTarget.startsWith('<') ? rawTarget.slice(1, -1).trim() : rawTarget;
	const altParts = alt.split('|');
	if (EXTERNAL_URL.test(target)) {
		ctx.count('externalImage');
		const text = altParts.filter((part) => !SIZE.test(part.trim())).join('|').trim() || target;
		return { text: stash(`[${text}](${rawTarget})`), media: false };
	}

	const decoded = safeDecodeUri(target);
	const file = OTHER_TARGET.test(target) ? null : lookupFile(ctx.resolver, decoded);
	if (!file) {
		ctx.count('missingEmbed');
		// A data: URL can be huge, so it never becomes the visible text.
		return { text: stash(target.toLowerCase().startsWith('data:') ? 'image' : missingName(decoded)), media: false };
	}
	const size = altParts.some((part) => SIZE.test(part.trim()));
	return describeFile(file, size, () => `[[${decoded.replace(/\.md$/i, '')}]]`, ctx, stash);
}

function convertMatch(match: RegExpMatchArray, ctx: EmbedContext, stash: (text: string) => string): Outcome {
	return match[1] !== undefined
		? convertWikiEmbed(match[1], ctx, stash)
		: convertImageEmbed(match[2] ?? '', match[3] ?? '', ctx, stash);
}

/**
 * Converts the embeds of one line: images become `![name](assets/…)`, audio and video become links
 * that must stand alone in a paragraph, everything else degrades to text.
 */
export function convertEmbeds(line: string, ctx: EmbedContext): EmbedLine {
	const stash = (text: string) => ctx.stash?.(text) ?? text;
	const matches = [...line.matchAll(EMBED)].filter((match) => line[(match.index ?? 0) - 1] !== '\\');
	const standalone = matches.length === 1 && line.trim() === matches[0]?.[0];

	let out = '';
	let last = 0;
	const trailing: string[] = [];
	for (const match of matches) {
		const start = match.index ?? 0;
		const outcome = convertMatch(match, ctx, stash);
		if (outcome.media && standalone) return { line: outcome.text, trailing: [], standalone: true };
		out += line.slice(last, start);
		last = start + match[0].length;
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

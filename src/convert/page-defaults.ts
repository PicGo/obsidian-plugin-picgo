/**
 * What a page needs that an Obsidian note usually leaves implicit: the title shown in the page body (Obsidian
 * shows the file name above the note, PicGo Pages only render the Markdown) and the page language (PicGo Pages
 * fall back to English without a `lang` property).
 */

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** Lines outside fenced code blocks. */
function proseLines(markdown: string): string[] {
	const lines: string[] = [];
	let fence: string | null = null;
	for (const line of markdown.split('\n')) {
		const marker = FENCE.exec(line)?.[1];
		if (fence) {
			if (marker && marker[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = null;
			continue;
		}
		if (marker) {
			fence = marker;
			continue;
		}
		lines.push(line);
	}
	return lines;
}

/** Text of an ATX heading of level one or two (`# x`, `## x`), else null. */
function atxTitle(line: string): string | null {
	const match = /^ {0,3}#{1,2}(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
	return match ? (match[1] ?? '').trim() : null;
}

/**
 * Text of every level-one and level-two heading outside code, in order (many notes use `##` for their title).
 * `first` says whether the body starts with one.
 */
export function titleHeadings(markdown: string): { first: boolean; texts: string[] } {
	const lines = proseLines(markdown);
	const texts: string[] = [];
	let first: boolean | null = null;
	for (let index = 0; index < lines.length; index++) {
		const line = lines[index] ?? '';
		let text = atxTitle(line);
		// Setext: a paragraph line underlined with `=` (level one) or `-` (level two).
		if (text === null && line.trim() && !/^ {0,3}[#>\-*+|]/.test(line) && /^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[index + 1] ?? '')) {
			text = line.trim();
			index++;
		}
		if (first === null && line.trim()) first = text !== null;
		if (text !== null) texts.push(text);
	}
	return { first: first ?? false, texts };
}

const normalize = (text: string) => text.replace(/\\(.)/g, '$1').replace(/\s+/g, ' ').trim().toLowerCase();

/** Escapes what could turn a title into something other than plain heading text. */
export function headingText(title: string): string {
	return title.replace(/[\r\n]+/g, ' ').replace(/[\\`*_[\]<>~|$&#!]/g, '\\$&');
}

/**
 * `# title` for the top of the page, unless the note already starts with a level-one or level-two heading, or has
 * one of those that says the same as the title. Headings in code blocks do not count.
 */
export function titleHeading(body: string, title: string): string {
	if (!title.trim()) return '';
	const { first, texts } = titleHeadings(body);
	if (first || texts.some((text) => normalize(text) === normalize(title))) return '';
	return `# ${headingText(title)}\n\n`;
}

function validLanguage(value: string): string | null {
	try {
		return new Intl.Locale(value).toString();
	} catch {
		return null;
	}
}

/** Obsidian's `zh` is Simplified Chinese; everything else is already a language tag. */
function uiLanguage(language: string | undefined): string | null {
	if (!language) return null;
	if (language.toLowerCase() === 'zh') return 'zh-CN';
	return validLanguage(language);
}

function chineseVariant(language: string | null): string {
	if (!language) return 'zh-CN';
	const locale = new Intl.Locale(language);
	if (locale.language !== 'zh') return 'zh-CN';
	const traditional = locale.script ? locale.script === 'Hant' : ['TW', 'HK', 'MO'].includes(locale.region ?? '');
	return traditional ? 'zh-TW' : 'zh-CN';
}

/** Characters per script in the prose of `markdown`, without code, URLs and HTML tags. */
export function scriptCounts(markdown: string) {
	const text = proseLines(markdown)
		.join('\n')
		.replace(/`[^`\n]*`/g, ' ')
		.replace(/<[^>\n]*>/g, ' ')
		.replace(/\]\([^)\n]*\)/g, ']')
		.replace(/\b[a-z][\w+.-]*:\/\/\S+/gi, ' ');
	const count = (value: string, pattern: RegExp) => value.match(pattern)?.length ?? 0;
	const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
	return {
		kana: count(text, /[\p{Script=Hiragana}\p{Script=Katakana}]/gu),
		hangul: count(text, /\p{Script=Hangul}/gu),
		han: count(text, /\p{Script=Han}/gu),
		/** Words, not letters: one CJK character carries about as much as one word. */
		words: count(text.replace(cjk, ' '), /[\p{L}\p{M}]+/gu),
	};
}

/**
 * A language for a page whose note does not name one. CJK text wins when it is at least as present as other words.
 * Within it, Hangul in the majority means Korean. Japanese mixes kana with many Han characters, so kana is judged by
 * its share: normal Japanese prose is far above 20%, while Japanese titles quoted in Chinese (or words in a Korean
 * note) stay below it. The rest is Chinese, Traditional only if Obsidian is set to it. Without CJK text the Obsidian
 * language is used if it is not a CJK one, else English.
 */
export function inferLanguage(body: string, obsidianLanguage?: string): string {
	const ui = uiLanguage(obsidianLanguage);
	const { kana, hangul, han, words } = scriptCounts(body);
	const cjk = kana + hangul + han;
	if (cjk > 0 && cjk >= words) {
		if (hangul > cjk / 2) return 'ko';
		if (kana >= cjk * 0.2) return 'ja';
		return han > 0 ? chineseVariant(ui) : 'ja';
	}
	if (words === 0 && ui) return ui;
	if (ui && !/^(zh|ja|ko)\b/.test(ui)) return ui;
	return 'en';
}

/** The `lang` the note names, else an inferred one. */
export function pageLanguage(properties: Record<string, unknown>, body: string, obsidianLanguage?: string): string {
	const lang = properties.lang;
	if (typeof lang === 'string' && lang.trim()) return lang.trim();
	return inferLanguage(body, obsidianLanguage);
}

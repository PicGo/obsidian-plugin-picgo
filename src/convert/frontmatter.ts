const TITLE_MAX_UTF16_UNITS = 240;
const STRING_KEYS = ['lang', 'template', 'font'] as const;

/**
 * Removes a leading `---` block closed by `---` or `...`; returns the text unchanged if it is not closed.
 * Tolerant on purpose (BOM, trailing blanks, CRLF): a missed block would publish private properties.
 */
export function stripFrontmatter(text: string): string {
	const source = text.startsWith('\uFEFF') ? text.slice(1) : text;
	const lines = source.split('\n');
	if (!/^---[ \t]*\r?$/.test(lines[0] ?? '')) return text;
	const close = lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)[ \t]*\r?$/.test(line));
	if (close === -1) return text;
	return lines.slice(close + 1).join('\n');
}

function yamlString(value: string): string {
	return JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/**
 * The only frontmatter the server accepts: whitelisted keys plus the fixed client marker.
 * Every other property (secret, tags, ...) is dropped on purpose.
 */
export function pageFrontmatter(properties: Record<string, unknown>): string {
	const lines = ['---'];
	for (const key of STRING_KEYS) {
		const value = properties[key];
		if (typeof value === 'string' && value.trim() !== '') lines.push(`${key}: ${yamlString(value.trim())}`);
	}
	if (typeof properties.outline === 'boolean') lines.push(`outline: ${properties.outline}`);
	lines.push('picgo-client: obsidian', '---', '');
	return lines.join('\n');
}

export function pageTitle(properties: Record<string, unknown>, fileBasename: string): string {
	const title = properties.title;
	const chosen = typeof title === 'string' && title.trim() !== '' ? title.trim() : fileBasename;
	// The server limits `title` by UTF-16 length (zod `.max`), so count units but never split a surrogate pair.
	let truncated = '';
	for (const char of chosen) {
		if (truncated.length + char.length > TITLE_MAX_UTF16_UNITS) break;
		truncated += char;
	}
	return truncated;
}

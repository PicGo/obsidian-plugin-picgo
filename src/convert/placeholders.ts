const PENDING_ORIGIN = 'https://picgo-pending.invalid';
// Match whole URLs delimited by whitespace or Markdown punctuation, not prefixes of other URLs.
const PLACEHOLDER = new RegExp(
	String.raw`(^|[\s(<\x60'"\[])(${PENDING_ORIGIN.replace('.', '\\.')}\/([a-z0-9-]+)\/[0-9]+)(?=$|[\s)>\x60'"\]])`,
	'g',
);

export function placeholderFor(index: number, nonce: string): string {
	return `${PENDING_ORIGIN}/${nonce}/${index}`;
}

export function findPlaceholders(markdown: string, nonce: string): string[] {
	const found: string[] = [];
	for (const [, , placeholder, token] of markdown.matchAll(PLACEHOLDER)) {
		if (token === nonce && placeholder !== undefined) found.push(placeholder);
	}
	return found;
}

export function replacePlaceholders(markdown: string, urls: ReadonlyMap<string, string>): string {
	return markdown.replace(PLACEHOLDER, (_match, prefix: string, placeholder: string) =>
		prefix + (urls.get(placeholder) ?? placeholder),
	);
}

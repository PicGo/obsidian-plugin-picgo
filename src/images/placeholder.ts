/**
 * The text that stands in for an image while it uploads. Each one carries its own id, so several uploads (one
 * paste of many images, or pastes that overlap) can finish in any order, and edits made meanwhile do not matter:
 * the placeholder is found again by its text instead of by a position that may have moved.
 */
export function uploadingText(label: string, id: string): string {
	return `![${label.replace(/[[\]\\\r\n]/g, '')}… ${id}]()`;
}

/** Eight lowercase letters and digits from `bytes` (e.g. `crypto.getRandomValues(new Uint8Array(8))`). */
export function placeholderId(bytes: Uint8Array): string {
	return Array.from(bytes, (b) => '0123456789abcdefghijklmnopqrstuvwxyz'[b % 36]).join('');
}

/** `text` with the first occurrence of `placeholder` replaced, or null when the placeholder is gone. */
export function replacePlaceholder(text: string, placeholder: string, replacement: string): string | null {
	const at = text.indexOf(placeholder);
	if (at < 0) return null;
	return text.slice(0, at) + replacement + text.slice(at + placeholder.length);
}

/** What to insert at the cursor right away: pasted text first, then one placeholder per image on its own line. */
export function pendingInsertion(text: string, placeholders: string[]): string {
	return [...(text ? [text] : []), ...placeholders].join('\n');
}

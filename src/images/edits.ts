/** A replacement of `source.slice(start, end)` by `text`, in offsets of the text before any edit. */
export interface TextEdit {
	start: number;
	end: number;
	text: string;
}

/**
 * Where `offset` ends up after `edits` (sorted, not overlapping). Text before an edit keeps its place, text after it
 * moves by the change in length. A position inside a replaced range, or at its end, goes after the new text; at its
 * start, before it. This is how the editor maps the cursor, so the user's cursor never jumps to an edit.
 */
export function mapOffset(offset: number, edits: TextEdit[]): number {
	let shift = 0;
	for (const edit of edits) {
		if (offset <= edit.start) break;
		if (offset < edit.end) return edit.start + shift + edit.text.length;
		shift += edit.text.length - (edit.end - edit.start);
	}
	return offset + shift;
}

export function applyToText(source: string, edits: TextEdit[]): string {
	let result = '',
		at = 0;
	for (const edit of edits) {
		result += source.slice(at, edit.start) + edit.text;
		at = edit.end;
	}
	return result + source.slice(at);
}

/** A fence segment is kept verbatim, including its opening and closing lines. */
export type Segment = { type: 'text'; lines: string[] } | { type: 'fence'; info: string; lines: string[] };

export const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
export const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/** Splits a note body into text segments and fenced code blocks (``` and ~~~). */
export function splitSegments(body: string): Segment[] {
	const segments: Segment[] = [];
	let text: string[] = [];
	let fence: { char: string; length: number; info: string; lines: string[] } | null = null;

	const flushText = () => {
		if (text.length > 0) segments.push({ type: 'text', lines: text });
		text = [];
	};

	for (const line of body.split('\n')) {
		if (fence) {
			fence.lines.push(line);
			const close = FENCE_CLOSE.exec(line)?.[1];
			if (close && close.startsWith(fence.char) && close.length >= fence.length) {
				segments.push({ type: 'fence', info: fence.info, lines: fence.lines });
				fence = null;
			}
			continue;
		}
		const open = FENCE_OPEN.exec(line);
		const marker = open?.[1];
		const info = (open?.[2] ?? '').trim();
		// A backtick fence cannot have a backtick in its info string.
		if (marker && !(marker.startsWith('`') && info.includes('`'))) {
			flushText();
			fence = { char: marker.charAt(0), length: marker.length, info, lines: [line] };
			continue;
		}
		text.push(line);
	}
	flushText();
	// An unclosed fence runs to the end of the note.
	if (fence) segments.push({ type: 'fence', info: fence.info, lines: fence.lines });
	return segments;
}

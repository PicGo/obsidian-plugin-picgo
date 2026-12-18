import type { Editor, EditorSelection } from 'obsidian';
import { mapOffset, type TextEdit } from '../images/edits';

/**
 * Applies `edits` (offsets of the current text) in one transaction that changes only those ranges, never the whole
 * note. The user's selections stay where they were, moved only by the change in length before them; nothing is
 * scrolled or focused. If the editor maps a selection differently, it is put back where it belongs.
 */
export function applyEdits(editor: Editor, edits: TextEdit[]): void {
	if (!edits.length) return;
	const toOffsets = (selection: EditorSelection) => ({
		anchor: editor.posToOffset(selection.anchor),
		head: editor.posToOffset(selection.head),
	});
	const before = editor.listSelections().map(toOffsets);
	editor.transaction({
		changes: edits.map((edit) => ({ from: editor.offsetToPos(edit.start), to: editor.offsetToPos(edit.end), text: edit.text })),
	});
	const expected = before.map((selection) => ({
		anchor: mapOffset(selection.anchor, edits),
		head: mapOffset(selection.head, edits),
	}));
	const actual = editor.listSelections().map(toOffsets);
	if (actual.length !== expected.length || actual.some((s, i) => s.anchor !== expected[i]!.anchor || s.head !== expected[i]!.head)) {
		editor.setSelections(expected.map((s) => ({ anchor: editor.offsetToPos(s.anchor), head: editor.offsetToPos(s.head) })));
	}
}

/**
 * Replaces the placeholder found by its text, wherever edits made meanwhile moved it. Each placeholder carries its
 * own id, so uploads finishing in any order each land on their own placeholder. False when it was removed.
 */
export function replaceInEditor(editor: Editor, placeholder: string, replacement: string): boolean {
	const at = editor.getValue().indexOf(placeholder);
	if (at < 0) return false;
	applyEdits(editor, [{ start: at, end: at + placeholder.length, text: replacement }]);
	return true;
}

/** Inserts at `offset` (a drop target) without moving the cursor, or like a paste at the selection when no offset. */
export function insertText(editor: Editor, text: string, offset?: number | null): void {
	if (offset === undefined || offset === null) editor.replaceSelection(text);
	else applyEdits(editor, [{ start: offset, end: offset, text }]);
}

/** The text offset under the mouse of a drop, from the CodeMirror view behind the editor; null if unknown. */
export function dropOffset(editor: Editor, event: DragEvent): number | null {
	const view = (editor as unknown as { cm?: { posAtCoords?(coords: { x: number; y: number }): number | null } }).cm;
	const offset = view?.posAtCoords?.({ x: event.clientX, y: event.clientY });
	return typeof offset === 'number' && offset >= 0 && offset <= editor.getValue().length ? offset : null;
}

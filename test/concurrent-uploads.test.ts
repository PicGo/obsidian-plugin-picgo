import { describe, expect, it } from 'vitest';
import type { Editor, EditorPosition, EditorSelection, EditorTransaction } from 'obsidian';
import { processImages } from '../src/images/batch';
import { pendingInsertion, uploadingText } from '../src/images/placeholder';
import { applyEdits, insertText, replaceInEditor } from '../src/obsidian/editor-edits';

/**
 * A text editor with the parts of Obsidian's `Editor` the upload code uses. Its transactions deliberately do not
 * map selections through the change, so a test fails unless `applyEdits` puts the cursor back itself.
 */
class FakeEditor {
	value: string;
	selections: { anchor: number; head: number }[];
	constructor(value: string, cursor = 0) {
		this.value = value;
		this.selections = [{ anchor: cursor, head: cursor }];
	}
	getValue() {
		return this.value;
	}
	posToOffset(pos: EditorPosition) {
		const lines = this.value.split('\n');
		let offset = 0;
		for (let line = 0; line < pos.line; line++) offset += (lines[line]?.length ?? 0) + 1;
		return offset + pos.ch;
	}
	offsetToPos(offset: number): EditorPosition {
		const before = this.value.slice(0, offset).split('\n');
		return { line: before.length - 1, ch: before[before.length - 1]!.length };
	}
	listSelections(): EditorSelection[] {
		return this.selections.map((s) => ({ anchor: this.offsetToPos(s.anchor), head: this.offsetToPos(s.head) }));
	}
	setSelections(ranges: EditorSelection[]) {
		this.selections = ranges.map((r) => ({ anchor: this.posToOffset(r.anchor), head: this.posToOffset(r.head ?? r.anchor) }));
	}
	transaction(tx: EditorTransaction) {
		const changes = (tx.changes ?? [])
			.map((c) => ({ from: this.posToOffset(c.from), to: this.posToOffset(c.to ?? c.from), text: c.text }))
			.sort((a, b) => a.from - b.from);
		let result = '',
			at = 0;
		for (const change of changes) {
			result += this.value.slice(at, change.from) + change.text;
			at = change.to;
		}
		this.value = result + this.value.slice(at);
		// Like an editor that does not map selections: offsets stay, only clamped to the new text.
		const clamp = (offset: number) => Math.min(offset, this.value.length);
		this.selections = this.selections.map((s) => ({ anchor: clamp(s.anchor), head: clamp(s.head) }));
	}
	replaceSelection(text: string) {
		const { anchor, head } = this.selections[0]!;
		const from = Math.min(anchor, head);
		this.value = this.value.slice(0, from) + text + this.value.slice(Math.max(anchor, head));
		this.selections = [{ anchor: from + text.length, head: from + text.length }];
	}
	/** The user types at the cursor. */
	type(text: string) {
		this.replaceSelection(text);
	}
	moveTo(offset: number) {
		this.selections = [{ anchor: offset, head: offset }];
	}
	get cursor() {
		return this.selections[0]!.head;
	}
	asEditor() {
		return this as unknown as Editor;
	}
}

function deferred() {
	let resolve!: () => void;
	const promise = new Promise<void>((r) => (resolve = r));
	return { promise, resolve };
}

const link = (name: string) => `![${name}](https://img.example.com/${name}.png)`;

describe('placeholders filled out of order', () => {
	it('puts A, B and C back at their own places when they finish C, A, B, while the user keeps typing', async () => {
		const doc = new FakeEditor('Intro.\n\nMiddle.\n\nEnd.', 6);
		const editor = doc.asEditor();
		const [a, b, c] = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc'].map((id) => uploadingText('PicGo Uploading', id));

		// A: pasted after "Intro."; B: pasted after "Middle." with a caption; C: dropped after "End." elsewhere.
		insertText(editor, `\n${a!}`);
		doc.moveTo(doc.value.indexOf('Middle.') + 'Middle.'.length);
		insertText(editor, `\n${pendingInsertion('caption', [b!])}`);
		doc.moveTo(doc.value.indexOf('Intro.'));
		insertText(editor, `\n${c!}`, doc.value.length);
		expect(doc.cursor).toBe(0);

		const done = { a: deferred(), b: deferred(), c: deferred() };
		const uploads = (['a', 'b', 'c'] as const).map(async (key) => {
			await done[key].promise;
			// The user typed somewhere else meanwhile, so every placeholder has moved.
			doc.moveTo(0);
			doc.type('x');
			const cursor = doc.cursor;
			expect(replaceInEditor(editor, { a, b, c }[key]!, link(key.toUpperCase()))).toBe(true);
			expect(doc.cursor).toBe(cursor);
		});
		done.c.resolve();
		await Promise.resolve();
		done.a.resolve();
		await Promise.resolve();
		done.b.resolve();
		await Promise.all(uploads);

		expect(doc.value).toBe(`xxxIntro.\n${link('A')}\n\nMiddle.\ncaption\n${link('B')}\n\nEnd.\n${link('C')}`);
	});

	it('keeps the order of several images from one paste, whatever order they finish in', () => {
		const doc = new FakeEditor('Before\nAfter', 6);
		const editor = doc.asEditor();
		const ids = ['11111111', '22222222', '33333333'].map((id) => uploadingText('PicGo Uploading', id));
		insertText(editor, `\n${pendingInsertion('', ids)}`);
		const cursor = doc.cursor;
		for (const index of [2, 0, 1]) expect(replaceInEditor(editor, ids[index]!, link(`img${index}`))).toBe(true);
		expect(doc.value).toBe(`Before\n${link('img0')}\n${link('img1')}\n${link('img2')}\nAfter`);
		expect(doc.cursor).toBe(cursor + doc.value.length - ('Before\n' + ids.join('\n') + '\nAfter').length);
	});

	it('leaves the cursor where it is when it sits before, inside a selection around, or after a placeholder', () => {
		const p = uploadingText('PicGo Uploading', 'pppppppp');
		const doc = new FakeEditor(`ab ${p} cd`, 1);
		doc.selections = [
			{ anchor: 1, head: 1 },
			{ anchor: 0, head: doc.value.length },
			{ anchor: doc.value.length, head: doc.value.length },
		];
		replaceInEditor(doc.asEditor(), p, 'IMG');
		expect(doc.value).toBe('ab IMG cd');
		expect(doc.selections).toEqual([
			{ anchor: 1, head: 1 },
			{ anchor: 0, head: 9 },
			{ anchor: 9, head: 9 },
		]);
	});

	it('reports a placeholder the user deleted instead of writing elsewhere', () => {
		const doc = new FakeEditor('nothing here');
		expect(replaceInEditor(doc.asEditor(), uploadingText('PicGo Uploading', 'gone0000'), 'IMG')).toBe(false);
		expect(doc.value).toBe('nothing here');
	});
});

describe('batch upload', () => {
	it('replaces every image at its own place, duplicates included, and keeps the cursor', async () => {
		const source = 'A ![[a.png]] text ![b](b.png)\n\n![again](a.png)\n![c](https://e.org/c.png) end';
		const doc = new FakeEditor(source, source.indexOf('text'));
		const order: string[] = [];
		const result = await processImages(source, {}, () => true, async (target) => {
			order.push(target);
			// Later images finish sooner; the result must not depend on it.
			await new Promise((resolve) => setTimeout(resolve, target === 'a.png' ? 5 : 0));
			return `https://img.example.com/${target.replace(/^.*\//, '')}`;
		});
		applyEdits(doc.asEditor(), result.edits);
		expect(doc.value).toBe(
			'A ![a.png](https://img.example.com/a.png) text ![b](https://img.example.com/b.png)\n\n' +
				'![again](https://img.example.com/a.png)\n![c](https://img.example.com/c.png) end',
		);
		expect(doc.value).toBe(result.text);
		expect(doc.value.slice(doc.cursor, doc.cursor + 4)).toBe('text');
		expect(order).toEqual(['a.png', 'b.png', 'https://e.org/c.png']);
	});
});

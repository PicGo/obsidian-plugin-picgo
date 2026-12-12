import { describe, expect, it } from 'vitest';
import { convertNote } from '../src/convert';
import { CALLOUT_TYPE_MAP, convertCallouts } from '../src/convert/callouts';
import type { ConvertResult, DegradationKind, LinkResolver } from '../src/convert/types';

const PUB = 'https://p.picgo.app/p/abc/1';

const resolver: LinkResolver = {
	file: () => null,
	note: (linkpath) => (linkpath === 'Pub' ? { vaultPath: 'Pub.md', publishedUrl: PUB } : null),
};

function run(text: string): ConvertResult {
	return convertNote({ text, fileBasename: 'note', properties: {}, resolver, nonce: '0123456789abcdef' });
}

function conv(text: string): string {
	return run(text).markdown;
}

function count(r: ConvertResult, kind: DegradationKind): number {
	return r.degradations[kind] ?? 0;
}

describe('callout type map', () => {
	it('maps every Obsidian type as in the spec', () => {
		const groups: Record<string, string[]> = {
			note: ['note', 'info', 'todo', 'abstract', 'summary', 'tldr', 'quote', 'cite', 'example'],
			tip: ['tip', 'hint', 'success', 'check', 'done', 'question', 'help', 'faq'],
			important: ['important'],
			warning: ['warning', 'attention'],
			caution: ['caution', 'danger', 'error', 'failure', 'fail', 'missing', 'bug'],
		};
		for (const [target, types] of Object.entries(groups)) {
			for (const type of types) expect(CALLOUT_TYPE_MAP[type]).toBe(target);
		}
		expect(Object.keys(CALLOUT_TYPE_MAP)).toHaveLength(Object.values(groups).flat().length);
	});
});

describe('convertNote callouts', () => {
	it('writes a GitHub alert with the title as a bold first line', () => {
		expect(conv('> [!info] Read this\n> body')).toContain('> [!NOTE]\n> **Read this**\n> body');
	});

	it('writes an alert without a title line when there is no title', () => {
		expect(conv('> [!bug]\n> x')).toContain('> [!CAUTION]\n> x');
		expect(conv('> [!TIP]\n> x')).toContain('> [!TIP]\n> x');
	});

	it('maps unknown types to note, ignoring case', () => {
		expect(conv('> [!whatever]\n> q')).toContain('> [!NOTE]');
		expect(conv('> [!WaRnInG] t\n> q')).toContain('> [!WARNING]\n> **t**\n> q');
		expect(conv('> [!Danger]\n> q')).toContain('> [!CAUTION]');
	});

	it('turns foldable callouts into details blocks and counts them', () => {
		const r = run('> [!faq]- Why?\n> because');
		expect(r.markdown).toContain('::: details Why?\nbecause\n:::');
		expect(count(r, 'calloutFoldable')).toBe(1);
		expect(conv('> [!tip]+\n> y')).toContain('::: details tip\ny\n:::');
		expect(conv('> [!TIP]+\n> y')).toContain('::: details tip\ny\n:::');
	});

	it('keeps blank lines around a details block and its body lines', () => {
		const r = run('before\n> [!note]- T\n> a\n>\n> b\nafter\n');
		expect(r.markdown).toContain('before\n\n::: details T\na\n\nb\n:::\n\nafter\n');
	});

	it('does not add blank lines at the start or end of the segment', () => {
		const out = conv('> [!note]- T\n> a\n');
		expect(out).toContain('---\n::: details T\na\n:::\n');
	});

	it('counts one foldable per callout', () => {
		const r = run('> [!a]- x\n> 1\n\n> [!b]+ y\n> 2\n');
		expect(count(r, 'calloutFoldable')).toBe(2);
	});

	it('removes the marker of a nested callout and keeps the title as bold', () => {
		const r = run('> [!note]\n> > [!warning] Inner\n> > z');
		expect(r.markdown).toContain('> > **Inner**\n> > z');
		expect(r.markdown).not.toContain('[!warning]');
		expect(count(r, 'calloutNested')).toBe(1);
	});

	it('drops a nested marker without a title entirely and counts every occurrence', () => {
		const r = run('> [!note]\n> > [!tip]\n> > a\n>\n> > [!bug]- B\n> > b\n');
		expect(r.markdown).toContain('> [!NOTE]\n> > a\n>\n> > **B**\n> > b\n');
		expect(count(r, 'calloutNested')).toBe(2);
		expect(count(r, 'calloutFoldable')).toBe(0);
	});

	it('removes nested markers inside a foldable callout', () => {
		const r = run('> [!note]- Outer\n> > [!tip] Inner\n> > z\n');
		expect(r.markdown).toContain('::: details Outer\n> **Inner**\n> z\n:::');
		expect(count(r, 'calloutNested')).toBe(1);
		expect(count(r, 'calloutFoldable')).toBe(1);
	});

	it('leaves normal quotes and non-callout brackets alone', () => {
		const text = '> quote\n> [!not a callout]\n\n[!note] outside\n';
		const r = run(text);
		expect(r.markdown).toContain(text);
		expect(r.degradations).toEqual({});
	});

	it('only starts a callout on the first line of a quote block', () => {
		const text = '> intro\n> [!note] later\n';
		expect(conv(text)).toContain(text);
	});

	it('starts a new callout after a blank line between quotes', () => {
		expect(conv('> [!tip] A\n> a\n\n> [!info] B\n> b\n')).toContain(
			'> [!TIP]\n> **A**\n> a\n\n> [!NOTE]\n> **B**\n> b\n',
		);
	});

	it('accepts an indented marker and a compact quote prefix', () => {
		expect(conv('>[!info] T\n>body\n')).toContain('> [!NOTE]\n> **T**\n>body\n');
	});

	it('handles callouts inside quote-less contexts of lists unchanged', () => {
		const text = '- > [!note] x\n';
		expect(conv(text)).toContain(text);
	});

	it('does not read fenced code inside a callout as callout markers', () => {
		const text = '> [!note] T\n> ```\n> > [!tip] shown\n> ```\n> after\n';
		const r = run(text);
		expect(r.markdown).toContain('> [!NOTE]\n> **T**\n> ```\n> > [!tip] shown\n> ```\n> after\n');
		expect(count(r, 'calloutNested')).toBe(0);
	});

	it('keeps fenced code inside a details block as it is', () => {
		const r = run('> [!note]- T\n> ```js\n> > [!x] y\n> ```\n');
		expect(r.markdown).toContain('::: details T\n```js\n> [!x] y\n```\n:::');
		expect(count(r, 'calloutNested')).toBe(0);
	});

	it('does not read a tilde fence inside a callout as callout markers', () => {
		const r = run('> [!note] T\n> ~~~\n> > [!tip] shown\n> ~~~\n> > [!bug] real\n');
		expect(r.markdown).toContain('> [!NOTE]\n> **T**\n> ~~~\n> > [!tip] shown\n> ~~~\n> > **real**\n');
		expect(count(r, 'calloutNested')).toBe(1);
		const folded = run('> [!note]- T\n> ~~~\n> > [!tip] shown\n> ~~~\n');
		expect(folded.markdown).toContain('::: details T\n~~~\n> [!tip] shown\n~~~\n:::');
	});

	it('still converts links and embeds inside callout bodies', () => {
		const r = run('> [!tip] See [[Pub]]\n> and [[Nope]] and ==hot==\n');
		expect(r.markdown).toContain(`> [!TIP]\n> **See [Pub](${PUB})**\n> and Nope and hot\n`);
		const folded = run('> [!tip]- Title\n> see [[Pub]]\n');
		expect(folded.markdown).toContain(`::: details Title\nsee [Pub](${PUB})\n:::`);
	});

	it('does not process a callout inside a comment or fenced code', () => {
		const r = run('%% > [!note]- hidden\n> x %%\n\n```\n> [!tip]- code\n> y\n```\n');
		expect(r.markdown).toContain('```\n> [!tip]- code\n> y\n```');
		expect(count(r, 'calloutFoldable')).toBe(0);
	});

	it('uses the plain type name text for a titled bold line with markup', () => {
		expect(conv('> [!note] A *b* `c`\n> x\n')).toContain('> [!NOTE]\n> **A *b* `c`**\n> x\n');
	});
});

describe('convertCallouts', () => {
	it('works on a list of lines', () => {
		const kinds: DegradationKind[] = [];
		const out = convertCallouts(['> [!hint]- Q', '> a', '', 'z'], (kind: DegradationKind) => {
			kinds.push(kind);
		});
		expect(out).toEqual(['::: details Q', 'a', ':::', '', 'z']);
		expect(kinds).toEqual(['calloutFoldable']);
	});
});

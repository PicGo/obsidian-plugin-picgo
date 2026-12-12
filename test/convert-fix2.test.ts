import { describe, expect, it } from 'vitest';
import { convertNote } from '../src/convert';
import { findCodeSpans } from '../src/convert/inline-syntax';
import type { ConvertResult, LinkResolver } from '../src/convert/types';

const resolver: LinkResolver = { file: () => null, note: () => null };

function run(text: string): ConvertResult {
	return convertNote({ text, fileBasename: 'note', properties: {}, resolver, nonce: '0123456789abcdef' });
}

const FM = '---\npicgo-client: obsidian\n---\n';
function body(text: string): string {
	const r = run(text);
	expect(r.markdown.startsWith(FM)).toBe(true);
	return r.markdown.slice(FM.length);
}

describe('F1 a backslash before a closing backtick does not escape it', () => {
	it('closes a code span at a backtick that follows a backslash', () => {
		expect(findCodeSpans('`C:\\` a `b`')).toEqual([
			[0, 5],
			[8, 11],
		]);
	});

	it('removes a comment that follows a code span ending in a backslash', () => {
		const r = run('Path `C:\\` %% PRIVATE %% then `after`\n');
		expect(r.markdown).not.toContain('PRIVATE');
		expect(r.markdown).toContain('`C:\\`');
		expect(r.markdown).toContain('then `after`');
		expect(r.degradations.commentRemoved).toBe(1);
	});

	it('still lets a backslash shorten an opening run', () => {
		expect(findCodeSpans('\\`not code` a')).toEqual([]);
		expect(findCodeSpans('\\``a`')).toEqual([[2, 5]]);
		const r = run('\\`not code` %% SECRET %%\n');
		expect(r.markdown).not.toContain('SECRET');
		expect(r.markdown).toContain('\\`not code`');
	});

	it('keeps comment marks that sit inside a real code span', () => {
		expect(body('use `a\\` and `%%b%%` ok\n')).toBe('use `a\\` and `%%b%%` ok\n');
	});
});

describe('F2 comment removal is linear in the paragraph length', () => {
	const cases: [string, string, number][] = [
		['200 KB', '%%x%% public\n', 200_000],
		['200 KB with a backtick in each comment', '%%`%% public\n', 200_000],
	];
	for (const [name, unit, size] of cases) {
		it(`converts ${name} of one paragraph quickly`, () => {
			const count = Math.ceil(size / unit.length);
			const started = performance.now();
			const out = body(unit.repeat(count));
			const elapsed = performance.now() - started;
			expect(out).toBe(' public\n'.repeat(count));
			expect(elapsed).toBeLessThan(1000);
		}, 30_000);
	}

	it('converts 1 MB of one paragraph quickly', () => {
		const count = Math.ceil(1_000_000 / 13);
		const started = performance.now();
		const out = body('%%x%% public\n'.repeat(count));
		const elapsed = performance.now() - started;
		expect(out).not.toContain('x');
		expect(out).toBe(' public\n'.repeat(count));
		expect(elapsed).toBeLessThan(5000);
	}, 60_000);

	it('keeps comments next to code spans across a paragraph', () => {
		expect(body('a `%%k%%` %%x%% b `c`\n%%y%% d\n')).toBe('a `%%k%%`  b `c`\n d\n');
	});
});

describe('F3 only 1. and bullets interrupt a paragraph', () => {
	it('does not treat a fence after "2." as code when it continues a paragraph', () => {
		const r = run('intro\n2. ~~~\n   %% PRIVATE %%\n   ~~~\n');
		expect(r.markdown).not.toContain('PRIVATE');
	});

	it('does not let a later item of a paragraph-continuation list start code', () => {
		const r = run('intro\n2. a\n3. ~~~\n   %% PRIVATE %%\n   ~~~\n');
		expect(r.markdown).not.toContain('PRIVATE');
	});

	it('keeps a fence in an ordered item that starts with 1 or in a bullet item', () => {
		expect(body('intro\n1. ~~~\n   %% KEEP %%\n   ~~~\n')).toContain('   %% KEEP %%');
		expect(body('intro\n- ~~~\n  %% KEEP %%\n  ~~~\n')).toContain('  %% KEEP %%');
	});

	it('keeps a fence in an item of a list that is already open or starts after a blank line', () => {
		expect(body('1. a\n2. ~~~\n   %% KEEP %%\n   ~~~\n')).toContain('   %% KEEP %%');
		expect(body('intro\n\n2. ~~~\n   %% KEEP %%\n   ~~~\n')).toContain('   %% KEEP %%');
		expect(body('# Head\n2. ~~~\n   %% KEEP %%\n   ~~~\n')).toContain('   %% KEEP %%');
	});
});

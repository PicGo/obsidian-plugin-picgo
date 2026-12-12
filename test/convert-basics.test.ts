import { describe, expect, it } from 'vitest';
import { convertNote } from '../src/convert';
import { pageFrontmatter, pageTitle, stripFrontmatter } from '../src/convert/frontmatter';
import { splitSegments } from '../src/convert/segments';
import type { LinkResolver } from '../src/convert/types';

const resolver: LinkResolver = {
	file: () => null,
	note: () => null,
};

const FM = '---\npicgo-client: obsidian\n---\n';

function md(text: string, properties: Record<string, unknown> = {}) {
	return convertNote({ text, fileBasename: 'note', properties, resolver, nonce: '0123456789abcdef' });
}

function body(text: string): string {
	const result = md(text);
	expect(result.markdown.startsWith(FM)).toBe(true);
	return result.markdown.slice(FM.length);
}

describe('convertNote frontmatter and comments', () => {
	it('keeps only whitelisted page properties and removes comments', () => {
		const r = convertNote({
			text: '---\ntitle: Hello\nsecret: x\nlang: zh-CN\noutline: false\n---\nA %%hide\nme%% B\n',
			fileBasename: 'note',
			properties: { title: 'Hello', secret: 'x', lang: 'zh-CN', outline: false },
			resolver,
			nonce: '0123456789abcdef',
		});
		expect(r.title).toBe('Hello');
		expect(r.markdown).toBe('---\nlang: "zh-CN"\noutline: false\npicgo-client: obsidian\n---\nA  B\n');
		expect(r.markdown).not.toContain('secret');
		expect(r.degradations.commentRemoved).toBe(1);
		expect(r.assets).toEqual([]);
	});

	it('always starts with a generated frontmatter, even without properties', () => {
		expect(md('hello\n').markdown).toBe(`${FM}hello\n`);
	});

	it('does not leak a frontmatter block with private properties', () => {
		const r = md('---\nsecret: hunter2\ntags: [a]\n---\nhi\n', { secret: 'hunter2', tags: ['a'] });
		expect(r.markdown).toBe(`${FM}hi\n`);
	});

	it('handles CRLF line endings in frontmatter and body', () => {
		expect(body('---\r\ntitle: x\r\n---\r\nhello\r\n')).toBe('hello\n');
	});

	it('never publishes private properties when the frontmatter is slightly irregular', () => {
		for (const text of [
			'\uFEFF---\nsecret: hunter2\n---\nhi\n',
			'--- \nsecret: hunter2\n---\nhi\n',
			'---\nsecret: hunter2\n...  \nhi\n',
			'---\r\nsecret: hunter2\r\n---\r\nhi\r\n',
			'\uFEFF---\r\nsecret: hunter2\r\n--- \r\nhi\r\n',
		]) {
			const r = md(text, { secret: 'hunter2' });
			expect(r.markdown).not.toContain('hunter2');
			expect(r.markdown).toBe(`${FM}hi\n`);
		}
	});

	it('refuses to convert a segment when no placeholder character is free', () => {
		let allPrivateUse = '';
		for (let code = 0xe000; code <= 0xf8ff; code++) allPrivateUse += String.fromCharCode(code);
		expect(() => md(`a %%secret%% ${allPrivateUse}\n`)).toThrow('too many private-use characters');
	});

	it('removes comments spanning blank lines inside one text segment', () => {
		const r = md('a %%x\n\ny%% b\n');
		expect(r.markdown).toBe(`${FM}a  b\n`);
		expect(r.degradations.commentRemoved).toBe(1);
	});

	it('removes an unclosed %% to the end of the note, fences included', () => {
		expect(body('keep\n%%gone\nmore\n')).toBe('keep\n');
		// A fence line inside a comment does not open code; the comment keeps running.
		expect(body('a %%x\n```\nk\n```\nafter ==y==\n')).toBe('a ');
	});

	it('removes html comments, closed and unclosed, and counts each comment', () => {
		const r = md('x <!-- a\nb --> y\n');
		expect(r.markdown).toContain('x  y');
		expect(body('a %%1%% b <!-- 2 --> c\n')).toBe('a  b  c\n');
		expect(md('a %%1%% b <!-- 2 --> c\n').degradations.commentRemoved).toBe(2);
		expect(body('t <!-- open\nstill\n')).toBe('t ');
		expect(md('t <!-- open\n').degradations.commentRemoved).toBe(1);
	});

	it('treats an html comment inside a %% comment as part of it', () => {
		const r = md('a %% <!-- x %% b\n');
		expect(r.markdown).toBe(`${FM}a  b\n`);
		expect(r.degradations.commentRemoved).toBe(1);
	});
});

describe('convertNote code protection', () => {
	it('leaves fenced code untouched', () => {
		const text = '```\n%%keep%% ==x== ![[a.png]]\n```\n';
		expect(md(text).markdown).toContain('%%keep%% ==x== ![[a.png]]');
		expect(body(text)).toBe(text);
	});

	it('recognises ~~~ fences, longer fences and indented fences', () => {
		for (const text of [
			'~~~\n%%k%% ==x==\n~~~\n',
			'````\n```\n%%k%% ==x==\n````\n',
			'   ```\n%%k%% ==x==\n   ```\n',
			'```\n~~~\n%%k%% ==x==\n```\n',
		]) {
			expect(body(text)).toBe(text);
		}
	});

	it('closes a fence with a longer fence of the same character', () => {
		expect(body('```\n%%k%%\n`````\nafter ==x==\n')).toBe('```\n%%k%%\n`````\nafter x\n');
	});

	it('treats an unclosed fence as code until the end of the file', () => {
		const text = 'before ==a==\n```\n%%k%% ==x==\nmore ^id\n';
		expect(body(text)).toBe('before a\n```\n%%k%% ==x==\nmore ^id\n');
	});

	it('does not treat a backtick info string as a fence', () => {
		expect(body('```a``` ==x==\n')).toBe('```a``` x\n');
	});

	it('leaves inline code untouched, including multi-backtick forms', () => {
		expect(md('use `%%a%%` and ==b== ok ^abc-1\n').markdown).toContain('use `%%a%%` and b ok\n');
		expect(body('see ``a`b %%x%% ==y== $z$`` end ==w==\n')).toBe('see ``a`b %%x%% ==y== $z$`` end w\n');
		expect(body('`$a$` and `==b==`\n')).toBe('`$a$` and `==b==`\n');
		expect(md('`%%a%%`\n').degradations).toEqual({});
	});

	it('does not treat unmatched backticks as inline code', () => {
		expect(body('a ` %%x%% b\n')).toBe('a `  b\n');
	});

	it('does not collide with user text that looks like a placeholder', () => {
		const text = 'a \uE0000\uE001 `c` \uE000\uE0000\uE001 ==b==\n';
		expect(body(text)).toBe('a \uE0000\uE001 `c` \uE000\uE0000\uE001 b\n');
	});
});

describe('convertNote inline marks', () => {
	it('unwraps highlights and counts each', () => {
		const r = md('==x== and ==y z==\n');
		expect(r.markdown).toBe(`${FM}x and y z\n`);
		expect(r.degradations.highlight).toBe(2);
	});

	it('does not touch lone or spaced equals signs', () => {
		expect(body('a == b == c\n')).toBe('a == b == c\n');
		expect(md('x = 1\n').degradations).toEqual({});
	});

	it('removes trailing block ids and standalone block id lines', () => {
		expect(body('para ^abc\n^solo\nnext\n')).toBe('para\n\nnext\n');
		expect(body('a^b and x ^id y\n')).toBe('a^b and x ^id y\n');
		expect(body('a %%c%% ^id\n')).toBe('a\n');
	});

	it('wraps inline math in code and counts each', () => {
		const r = md('E=$mc^2$\n');
		expect(r.markdown).toContain('E=`$mc^2$`');
		expect(md('x $a$ and $b$ y\n').degradations.math).toBe(2);
	});

	it('does not treat currency or spaced dollars as math', () => {
		for (const text of ['$5 and $10\n', '$ a$ and $b $\n', 'costs \\$a$ x\n', 'a $b\nc$\n']) {
			const r = md(text);
			expect(r.markdown).toBe(FM + text);
			expect(r.degradations.math).toBeUndefined();
		}
	});

	it('converts a standalone $$ block to a latex fence', () => {
		const r = md('a\n$$\nx^2 ==b==\ny\n$$\nc ==d==\n');
		expect(r.markdown).toBe(`${FM}a\n\`\`\`latex\nx^2 ==b==\ny\n\`\`\`\nc d\n`);
		expect(r.degradations.math).toBe(1);
		expect(r.degradations.highlight).toBe(1);
	});

	it('leaves an unclosed $$ block alone', () => {
		const r = md('$$\nx\n');
		expect(r.markdown).toBe(`${FM}$$\nx\n`);
		expect(r.degradations.math).toBeUndefined();
	});

	it('does not convert math inside fenced code', () => {
		expect(body('```\n$x$\n$$\ny\n$$\n```\n')).toBe('```\n$x$\n$$\ny\n$$\n```\n');
	});
});

describe('convertNote special fenced blocks', () => {
	it('counts mermaid and dataview blocks and keeps them verbatim', () => {
		const text = '```mermaid\ngraph TD\n```\n```dataview\nLIST\n```\n```dataviewjs\ndv.x()\n```\n';
		const r = md(text);
		expect(r.markdown).toBe(FM + text);
		expect(r.degradations.diagram).toBe(1);
		expect(r.degradations.dataview).toBe(2);
	});

	it('counts each mermaid block once', () => {
		const r = md('```mermaid\na\n```\n\n~~~mermaid\nb\n~~~\n');
		expect(r.degradations.diagram).toBe(2);
	});
});

describe('splitSegments', () => {
	it('splits text and fenced segments and keeps fence lines verbatim', () => {
		expect(splitSegments('a\n```js\nx\n```\nb\n')).toEqual([
			{ type: 'text', lines: ['a'] },
			{ type: 'fence', info: 'js', lines: ['```js', 'x', '```'] },
			{ type: 'text', lines: ['b', ''] },
		]);
	});

	it('handles an empty body and an unclosed fence', () => {
		expect(splitSegments('')).toEqual([{ type: 'text', lines: [''] }]);
		expect(splitSegments('```\nx')).toEqual([{ type: 'fence', info: '', lines: ['```', 'x'] }]);
	});

	it('round-trips the body when joined with newlines', () => {
		const text = 'a\n```\nx\n```\n\n~~~py\ny\n~~~~\nz';
		expect(
			splitSegments(text)
				.flatMap((s) => s.lines)
				.join('\n'),
		).toBe(text);
	});
});

describe('stripFrontmatter', () => {
	it('removes a leading block closed by --- or ...', () => {
		expect(stripFrontmatter('---\na: 1\n---\nbody\n')).toBe('body\n');
		expect(stripFrontmatter('---\na: 1\n...\nbody\n')).toBe('body\n');
		expect(stripFrontmatter('---\n---\nbody')).toBe('body');
	});

	it('returns the text unchanged when unclosed or not at the first line', () => {
		expect(stripFrontmatter('---\na: 1\nbody\n')).toBe('---\na: 1\nbody\n');
		expect(stripFrontmatter('\n---\na: 1\n---\nbody\n')).toBe('\n---\na: 1\n---\nbody\n');
		expect(stripFrontmatter('--\na: 1\n---\nbody\n')).toBe('--\na: 1\n---\nbody\n');
		expect(stripFrontmatter('text\n---\na\n---\n')).toBe('text\n---\na\n---\n');
	});

	it('tolerates a BOM, trailing blanks and CRLF on the delimiter lines', () => {
		expect(stripFrontmatter('\uFEFF---\na: 1\n---\nbody\n')).toBe('body\n');
		expect(stripFrontmatter('--- \na: 1\n---\nbody\n')).toBe('body\n');
		expect(stripFrontmatter('---\t\na: 1\n...  \nbody\n')).toBe('body\n');
		expect(stripFrontmatter('---\r\na: 1\r\n---\r\nbody\r\n')).toBe('body\r\n');
	});
});

describe('pageFrontmatter', () => {
	it('writes only whitelisted keys with JSON strings and a fixed client line', () => {
		expect(pageFrontmatter({ lang: 'en', template: 'blog', font: 'serif', outline: true, secret: 's', tags: ['t'] })).toBe(
			'---\nlang: "en"\ntemplate: "blog"\nfont: "serif"\noutline: true\npicgo-client: obsidian\n---\n',
		);
		expect(pageFrontmatter({})).toBe(FM);
	});

	it('ignores non-string and empty values', () => {
		expect(pageFrontmatter({ template: 123, font: ['a'], lang: '', outline: 'false' })).toBe(FM);
		expect(pageFrontmatter({ lang: '   ' })).toBe(FM);
	});

	it('escapes quotes and newlines in values', () => {
		expect(pageFrontmatter({ lang: 'a"b\nc' })).toBe('---\nlang: "a\\"b\\nc"\npicgo-client: obsidian\n---\n');
	});
});

describe('pageTitle', () => {
	it('uses the title property, else the file name', () => {
		expect(pageTitle({}, 'my note')).toBe('my note');
		expect(pageTitle({ title: 'Hi' }, 'n')).toBe('Hi');
		expect(pageTitle({ title: '' }, 'n')).toBe('n');
		expect(pageTitle({ title: '  ' }, 'n')).toBe('n');
		expect(pageTitle({ title: 42 }, 'n')).toBe('n');
	});

	it('truncates to 240 UTF-16 units without splitting surrogate pairs', () => {
		expect(pageTitle({ title: 'x'.repeat(300) }, 'n')).toHaveLength(240);
		const emoji = pageTitle({ title: '\u{1F600}'.repeat(300) }, 'n');
		expect(emoji.length).toBeLessThanOrEqual(240);
		expect(emoji).toBe('\u{1F600}'.repeat(120));
		expect(emoji).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
		// An odd boundary: 239 units of text, then an astral char that would reach 241.
		const edge = pageTitle({ title: `${'x'.repeat(239)}\u{1F600}` }, 'n');
		expect(edge).toBe('x'.repeat(239));
		expect(pageTitle({}, 'y'.repeat(300))).toHaveLength(240);
	});
});

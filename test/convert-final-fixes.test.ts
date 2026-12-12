import { describe, expect, it } from 'vitest';
import { convertNote } from '../src/convert';
import type { ConvertResult, LinkResolver, ResolvedFile, ResolvedNote } from '../src/convert/types';

function resolved(vaultPath: string): ResolvedFile {
	const name = vaultPath.slice(vaultPath.lastIndexOf('/') + 1);
	const dot = name.lastIndexOf('.');
	return { vaultPath, name, extension: dot === -1 ? '' : name.slice(dot + 1).toLowerCase() };
}

const FILES: Record<string, string> = {
	'a.png': 'attachments/a.png',
	'x.png': 'x.png',
	'pics/shot#1.png': 'pics/shot#1.png',
	'pics/what?.png': 'pics/what?.png',
	'pics/a:b.png': 'pics/a:b.png',
	'./pics/shot#1.png': 'pics/shot#1.png',
	'my file.png': 'my file.png',
};
const NOTES: Record<string, ResolvedNote> = {
	'Note A.md': { vaultPath: 'Note A.md', publishedUrl: 'https://p.picgo.app/p/a/1' },
};

const lookups: string[] = [];
const resolver: LinkResolver = {
	file: (linkpath) => {
		lookups.push(linkpath);
		return FILES[linkpath] ? resolved(FILES[linkpath]) : null;
	},
	note: (linkpath) => NOTES[linkpath] ?? null,
};

function run(text: string): ConvertResult {
	return convertNote({ text, fileBasename: 'note', properties: {}, resolver, nonce: '0123456789abcdef' });
}

const FM = '---\npicgo-client: obsidian\n---\n';
function body(text: string): string {
	const r = run(text);
	expect(r.markdown.startsWith(FM)).toBe(true);
	return r.markdown.slice(FM.length);
}

describe('A1 comments and code share one scanner', () => {
	it('does not let a fence line inside an html comment open code', () => {
		const r = run('<!--\n~~~\nPRIVATE\n~~~\n-->\npublic text\n');
		expect(r.markdown).not.toContain('PRIVATE');
		expect(r.markdown).toContain('public text');
		expect(r.degradations.commentRemoved).toBe(1);
	});

	it('does not let a fence line inside a %% comment open code', () => {
		const r = run('%%\n```\nPRIVATE\n```\n%%\npublic text\n');
		expect(r.markdown).not.toContain('PRIVATE');
		expect(r.markdown).toContain('public text');
	});

	it('does not pair a stray backtick in a heading with one inside the next line comment', () => {
		const r = run('# 记录 `\n<!-- 这里提到 ` 字符\nPRIVATE\n-->\n公开正文\n');
		expect(r.markdown).not.toContain('PRIVATE');
		expect(r.markdown).toContain('公开正文');
		expect(r.markdown).toContain('# 记录 `');
	});

	it('does not pair backticks across a blank line', () => {
		const r = run('a ` b\n\n%% PRIVATE `%% c\n');
		expect(r.markdown).not.toContain('PRIVATE');
	});

	it('keeps comment-like text inside real code spans and fences', () => {
		expect(body('use `%%a%%` and `<!-- b -->` ok\n')).toBe('use `%%a%%` and `<!-- b -->` ok\n');
		expect(body('```\n<!-- keep -->\n```\n')).toBe('```\n<!-- keep -->\n```\n');
	});
});

describe('A2 fences inside quotes, callouts and list items', () => {
	it('does not register an embed inside a quoted fence', () => {
		const text = '> ~~~md\n> ![[a.png]]\n> ~~~\n';
		const r = run(text);
		expect(r.assets).toEqual([]);
		expect(r.markdown.endsWith(text)).toBe(true);
	});

	it('does not delete text after a quoted fence that holds %%', () => {
		const text = '> ~~~\n> %% literal\n> ~~~\n\nafter text\n';
		const r = run(text);
		expect(r.markdown).toContain('> %% literal');
		expect(r.markdown).toContain('after text');
	});

	it('keeps the content of a fence inside a folded callout and only changes the quote prefix', () => {
		const r = run('> [!note]- T\n> ```\n> ![[a.png]] ==x==\n> ```\n');
		expect(r.assets).toEqual([]);
		expect(r.markdown).toContain('::: details T\n```\n![[a.png]] ==x==\n```\n:::');
	});

	it('protects a fence inside a list item', () => {
		const text = '- item\n  ```\n  ![[a.png]] %% x\n  ```\n\nafter\n';
		const r = run(text);
		expect(r.assets).toEqual([]);
		expect(r.markdown).toContain('  ![[a.png]] %% x');
		expect(r.markdown).toContain('after');
		expect(run('1. ```\n   ![[a.png]]\n   ```\n').assets).toEqual([]);
	});

	it('does not read an indented quote line as a callout marker', () => {
		const r = run('>     [!note] x\n> body\n');
		expect(r.markdown).toContain('>     [!note] x');
		expect(r.markdown).not.toContain('[!NOTE]');
	});
});

describe('A3 images the Hub extracts are registered or degraded', () => {
	it('registers an image whose alt text has nested brackets', () => {
		const r = run('![a [b]](x.png)\n');
		expect(r.assets.map((a) => a.fileName)).toEqual(['x.png']);
		expect(r.markdown).not.toContain('](x.png)');
	});

	it('resolves reference style images and registers them', () => {
		for (const text of ['![图][pic]\n\n[pic]: x.png\n', '![pic][]\n\n[pic]: x.png\n', '![pic]\n\n[PIC]: x.png\n']) {
			const r = run(text);
			expect(r.assets.map((a) => a.fileName)).toEqual(['x.png']);
			expect(r.markdown).toContain('![x.png](https://picgo-pending.invalid/0123456789abcdef/0)');
		}
	});

	it.each([
		[' %%', ' "相机 `命令 %%SECRET%%`"'],
		[' HTML', ' "相机 `命令 <!--SECRET-->`"'],
		[' a continuation-line', '\n  \'相机 `命令 %%SECRET%%`\''],
		[' a multiline', ' (相机 \\(命令\n  `命令 <!--SECRET-->`)'],
	])('strips comments from%s title of a kept HTTPS reference image', (_form, title) => {
		const r = run(`![照片][r]\n\n[r]: https://e.example/a.png${title}\n`);
		expect(r.markdown).not.toContain('SECRET');
		expect(r.markdown).toMatch(/!\[照片\]\[r\][\s\S]*\[r\]: https:\/\/e\.example\/a\.png/);
		expect(r.markdown).toContain('`命令 `');
	});

	it('degrades a reference image whose target is missing', () => {
		const r = run('![图][pic]\n\n[pic]: nowhere/gone.png\n');
		expect(r.assets).toEqual([]);
		expect(r.markdown).not.toMatch(/!\[[^\]]*\]\[pic\]/);
		expect(r.degradations.missingEmbed).toBe(1);
	});

	it('treats an even number of backslashes before ! as not escaped', () => {
		expect(run('\\\\![x](x.png)\n').assets.map((a) => a.fileName)).toEqual(['x.png']);
		expect(run('\\![x](x.png)\n').assets).toEqual([]);
	});
});

describe('A4 escaped pipe in table embeds', () => {
	it('keeps the image and counts the size', () => {
		const r = run('| a | b |\n| - | - |\n| ![[a.png\\|300]] | t |\n');
		expect(r.assets.map((a) => a.fileName)).toEqual(['a.png']);
		expect(r.degradations.imageSize).toBe(1);
		expect(r.degradations.missingEmbed).toBeUndefined();
		expect(r.markdown).toContain('| ![a.png](https://picgo-pending.invalid/0123456789abcdef/0) | t |');
	});
});

describe('A5 percent-encoded targets', () => {
	it('decodes %23, %3F, %3A and %20 per segment before the lookup', () => {
		for (const [target, name] of [
			['./pics/shot%231.png', 'shot#1.png'],
			['pics/what%3F.png', 'what?.png'],
			['pics/a%3Ab.png', 'a:b.png'],
			['my%20file.png', 'my file.png'],
		] as const) {
			const r = run(`![图](${target})\n`);
			expect(r.assets.map((a) => a.fileName)).toEqual([name]);
		}
	});

	it('never lets decoding introduce a slash and falls back to the raw segment on error', () => {
		lookups.length = 0;
		run('![x](pics%2Fshot.png) ![y](bad%E0%A4%A.png)\n');
		expect(lookups).toContain('pics%2Fshot.png');
		expect(lookups).toContain('bad%E0%A4%A.png');
	});

	it('decodes note link targets the same way', () => {
		const r = run('[x](Note%20A.md)\n');
		expect(r.markdown).toContain('[x](https://p.picgo.app/p/a/1)');
	});
});

describe('A6 linear scanning', () => {
	it('handles an unclosed link followed by a very long run of spaces quickly', () => {
		const spaces = ' '.repeat(100_000);
		for (const text of [`![x](${spaces}\n`, `[x](${spaces}\n`, `![x](a.png${spaces}\n`]) {
			const started = performance.now();
			run(text);
			expect(performance.now() - started).toBeLessThan(500);
		}
	});

	it('handles many backtick runs of different lengths quickly', () => {
		let text = '';
		for (let n = 1; n < 400; n++) text += `${'`'.repeat(n)} x `;
		const started = performance.now();
		run(`${text}\n`);
		expect(performance.now() - started).toBeLessThan(500);
	});
});

describe('A7 http link targets', () => {
	it('keeps the target of an http(s) link away from the later steps', () => {
		const r = run('[open ==me==](https://example.com/==token==) and [m](https://e.com/$a$-$b$)\n');
		expect(r.markdown).toContain('[open me](https://example.com/==token==)');
		expect(r.markdown).toContain('(https://e.com/$a$-$b$)');
	});
});

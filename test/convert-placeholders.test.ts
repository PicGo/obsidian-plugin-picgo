import { describe, expect, it } from 'vitest';
import { convertNote } from '../src/convert';
import { findPlaceholders, placeholderFor, replacePlaceholders } from '../src/convert/placeholders';
import type { LinkResolver } from '../src/convert/types';

const NONCE = '0123456789abcdef';
const PENDING = `https://picgo-pending.invalid/${NONCE}`;
const files = new Set(['a.png', 'dir1/x.png', 'dir2/x.png', 'v.mp4', 'a.mp3']);
const resolver: LinkResolver = {
	file(vaultPath) {
		if (!files.has(vaultPath)) return null;
		const name = vaultPath.slice(vaultPath.lastIndexOf('/') + 1);
		return { vaultPath, name, extension: name.slice(name.lastIndexOf('.') + 1) };
	},
	note: () => null,
};

function run(text: string) {
	return convertNote({ text, fileBasename: 'note', properties: {}, resolver, nonce: NONCE });
}

describe('convertNote placeholders', () => {
	it('same file twice → one asset, both replaced', () => {
		const r = run('![[a.png]]\n\n![[a.png]]\n');
		expect(r.assets).toHaveLength(1);
		expect(r.assets[0]?.placeholder).toBe(`${PENDING}/0`);
		expect(r.markdown).toContain(`![a.png](${PENDING}/0)\n\n![a.png](${PENDING}/0)\n`);
		const urls = new Map(r.assets.map(({ placeholder }) => [placeholder, 'https://m.example/a.png']));
		const replaced = replacePlaceholders(r.markdown, urls);
		expect(replaced.match(/!\[a\.png\]\(https:\/\/m\.example\/a\.png\)/g)).toHaveLength(2);
		expect(findPlaceholders(replaced, NONCE)).toEqual([]);
	});

	it('same name in two folders → two assets', () => {
		const r = run('![[dir1/x.png]] ![[dir2/x.png]]\n');
		expect(r.assets.map((asset) => asset.placeholder)).toEqual([`${PENDING}/0`, `${PENDING}/1`]);
		expect(findPlaceholders(r.markdown, NONCE)).toEqual([`${PENDING}/0`, `${PENDING}/1`]);
	});

	it('text that looks like a placeholder is not replaced', () => {
		const other = 'https://picgo-pending.invalid/other/0';
		const r = run(`${other}\n\n![[a.png]]\n`);
		expect(findPlaceholders(r.markdown, NONCE)).toEqual([`${PENDING}/0`]);
		const replaced = replacePlaceholders(r.markdown, new Map([[`${PENDING}/0`, 'https://m.example/a.png']]));
		expect(replaced).toContain(`${other}\n\n![a.png](https://m.example/a.png)`);
	});

	it('video and audio stay standalone links', () => {
		const r = run('before\n![[v.mp4]]\n![[a.mp3]]\nafter\n');
		expect(r.markdown).toContain(`\nbefore\n\n[v.mp4](${PENDING}/0)\n\n[a.mp3](${PENDING}/1)\n\nafter\n`);
	});

	it('external https images are kept as images', () => {
		const r = run('![x](https://e.example/x.png)\n');
		expect(r.markdown).toContain('\n![x](https://e.example/x.png)\n');
		expect(r.degradations).not.toHaveProperty('externalImage');
		expect(r.assets).toEqual([]);
	});

	it('strips Obsidian comments from HTTPS image titles with backticks', () => {
		const r = run('![图](https://e.example/a.png "示例 `命令 %%仅自己可见%%`")\n');
		expect(r.markdown).not.toContain('仅自己可见');
		expect(r.markdown).toContain('![图](https://e.example/a.png "示例 `命令 `")');
	});

	it('strips HTML comments from HTTPS image titles with backticks', () => {
		const r = run('![图](https://e.example/a.png "示例 `命令 <!-- 仅自己可见 -->`")\n');
		expect(r.markdown).not.toContain('仅自己可见');
		expect(r.markdown).toContain('![图](https://e.example/a.png "示例 `命令 `")');
	});

	it('external http images are kept as links without an externalImage degradation', () => {
		const r = run('![x|200](http://e.example/x.png)\n');
		expect(r.markdown).toContain('\n[x](http://e.example/x.png)\n');
		expect(r.degradations).not.toHaveProperty('externalImage');
		expect(r.assets).toEqual([]);
	});
});

describe('placeholderFor, findPlaceholders and replacePlaceholders', () => {
	it('does not replace an unknown index or a longer URL sharing the known prefix', () => {
		const known = placeholderFor(1, NONCE);
		const unknown = `${PENDING}/10`;
		const longer = `${PENDING}/1/extra`;
		expect(known).toBe(`${PENDING}/1`);
		const markdown = `[a](${known}) [b](${unknown}) [c](${longer})`;
		expect(findPlaceholders(markdown, NONCE)).toEqual([known, unknown]);
		const url = 'https://m.example/a.png?value=$&x=1';
		expect(replacePlaceholders(markdown, new Map([[known, url]]))).toBe(`[a](${url}) [b](${unknown}) [c](${longer})`);
	});
});

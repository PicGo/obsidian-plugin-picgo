import { describe, expect, it } from 'vitest';
import { convertNote } from '../src/convert';
import { AssetRegistry } from '../src/convert/assets';
import { convertEmbeds } from '../src/convert/embeds';
import { assetKind, contentTypeFor } from '../src/convert/media-types';
import type { ConvertResult, DegradationKind, LinkResolver, ResolvedFile } from '../src/convert/types';

const NONCE = '0123456789abcdef';
const PENDING = `https://picgo-pending.invalid/${NONCE}`;

function resolved(vaultPath: string): ResolvedFile {
	const name = vaultPath.slice(vaultPath.lastIndexOf('/') + 1);
	const dot = name.lastIndexOf('.');
	return { vaultPath, name, extension: dot === -1 ? '' : name.slice(dot + 1).toLowerCase() };
}

const VAULT: Record<string, string> = {
	'a.png': 'attachments/a.png',
	'dir1/x.png': 'dir1/x.png',
	'dir2/x.png': 'dir2/x.png',
	'v.mp4': 'v.mp4',
	'w.mov': 'w.mov',
	'song.mp3': 'song.mp3',
	'doc.pdf': 'doc.pdf',
	'My #1: photo?.png': 'pics/My #1: photo?.png',
	'a[1].png': 'a[1].png',
	'my file.png': 'my file.png',
	'photo (1).png': 'photo (1).png',
	'$x$ and $y$.png': '$x$ and $y$.png',
	'==hl==.png': '==hl==.png',
	'Other note': 'Other note.md',
};

const resolver: LinkResolver = {
	file: (linkpath) => (VAULT[linkpath] ? resolved(VAULT[linkpath]) : null),
	note: () => null,
};

function run(text: string): ConvertResult {
	return convertNote({ text, fileBasename: 'note', properties: {}, resolver, nonce: NONCE });
}

function count(r: ConvertResult, kind: DegradationKind): number {
	return r.degradations[kind] ?? 0;
}

function pendingHrefs(markdown: string): string[] {
	return [...markdown.matchAll(/\]\((https:\/\/picgo-pending\.invalid\/0123456789abcdef\/[0-9]+)\)/g)].map((m) => m[1] ?? '');
}

function expectHrefsMatchAssets(r: ConvertResult) {
	expect(new Set(pendingHrefs(r.markdown))).toEqual(new Set(r.assets.map((a) => a.placeholder)));
}

describe('convertNote embeds', () => {
	it('registers one asset for repeated images and counts image sizes', () => {
		const r = run('![[a.png|300]]\n\n![[a.png]]\n');
		expect(r.assets).toHaveLength(1);
		expect(r.markdown).toContain(`![a.png](${PENDING}/0)`);
		expect(count(r, 'imageSize')).toBe(1);
		expect(r.assets[0]).toMatchObject({ vaultPath: 'attachments/a.png', fileName: 'a.png', kind: 'image' });
		expectHrefsMatchAssets(r);
	});

	it('gives same-named files in different folders different placeholders', () => {
		const r = run('![[dir1/x.png]] ![[dir2/x.png]]\n');
		expect(r.assets).toHaveLength(2);
		expect(r.assets[0]?.placeholder).not.toBe(r.assets[1]?.placeholder);
		expect(r.assets.map((a) => a.fileName)).toEqual(['x.png', 'x.png']);
		expectHrefsMatchAssets(r);
	});

	it('keeps size and alias parts out of the output', () => {
		const r = run('![[a.png|alt text|300x200]] ![[a.png|just alias]]\n');
		expect(r.markdown.endsWith(`![a.png](${PENDING}/0) ![a.png](${PENDING}/0)\n`)).toBe(true);
		expect(count(r, 'imageSize')).toBe(1);
	});

	it('resolves an embed with a subpath through the file name part', () => {
		const r = run('![[doc.pdf#page=2]]\n');
		expect(r.markdown).toContain('doc.pdf');
		expect(count(r, 'unsupportedEmbed')).toBe(1);
		expect(r.assets).toEqual([]);
	});

	it('keeps the original name of a file with special characters', () => {
		const r = run('![[My #1: photo?.png]]\n');
		const asset = r.assets[0];
		expect(asset?.placeholder).toBe(`${PENDING}/0`);
		expect(asset?.fileName).toBe('My #1: photo?.png');
		expect(r.markdown).toContain(`![My #1: photo?.png](${PENDING}/0)`);
		expectHrefsMatchAssets(r);
	});

	it('writes pending URLs for files with awkward names', () => {
		const r = run('![x](a[1].png) ![[photo (1).png]] ![[my file.png]]\n');
		expect(r.assets).toHaveLength(3);
		expect(r.markdown).toContain('![a\\[1\\].png](');
		expect(r.markdown).toContain(`![photo (1).png](${PENDING}/1)`);
		expect(pendingHrefs(r.markdown)).toEqual([`${PENDING}/0`, `${PENDING}/1`, `${PENDING}/2`]);
		expectHrefsMatchAssets(r);
	});

	it('splits inline video out of its paragraph', () => {
		const v = run('see ![[v.mp4]] here\n');
		expect(v.markdown.endsWith(`\nsee  here\n\n[v.mp4](${PENDING}/0)\n`)).toBe(true);
		expect(v.assets[0]).toMatchObject({ kind: 'video', fileName: 'v.mp4' });
		expect(count(v, 'mediaSplit')).toBe(1);
		expectHrefsMatchAssets(v);
	});

	it('puts split media after the whole paragraph, before the next one', () => {
		const r = run('one ![[v.mp4]]\ntwo ![[song.mp3]]\n\nnext\n');
		expect(r.markdown.endsWith(`\none \ntwo \n\n[v.mp4](${PENDING}/0)\n\n[song.mp3](${PENDING}/1)\n\nnext\n`)).toBe(true);
		expect(count(r, 'mediaSplit')).toBe(2);
		expect(r.assets.map((a) => a.kind)).toEqual(['video', 'audio']);
	});

	it('replaces a line holding only media in place with blank lines around it', () => {
		const r = run('before\n![[v.mp4]]\nafter\n');
		expect(r.markdown.endsWith(`\nbefore\n\n[v.mp4](${PENDING}/0)\n\nafter\n`)).toBe(true);
		expect(count(r, 'mediaSplit')).toBe(0);
		const spaced = run('  ![[song.mp3]]  \n');
		expect(spaced.markdown.endsWith(`\n[song.mp3](${PENDING}/0)\n`)).toBe(true);
		expect(spaced.assets[0]?.kind).toBe('audio');
	});

	it('degrades unsupported, missing and note embeds', () => {
		const pdf = run('![[doc.pdf]]\n');
		expect(pdf.markdown).toContain('doc.pdf');
		expect(pdf.markdown).not.toContain('![');
		expect(count(pdf, 'unsupportedEmbed')).toBe(1);
		expect(pdf.assets).toEqual([]);

		const missing = run('![[folder/nope.png]] and ![x](gone.png)\n');
		expect(missing.markdown).toMatch(/\nnope\.png and gone\.png\n$/);
		expect(count(missing, 'missingEmbed')).toBe(2);
		expect(missing.assets).toEqual([]);

		const note = run('a ![[Other note]] b ![[Other note#Head|alias]]\n');
		// The link step turns the plain wikilinks of note embeds into text (this resolver publishes no note).
		expect(note.markdown).toMatch(/\na Other note b alias\n$/);
		expect(count(note, 'unpublishedLink')).toBe(2);
		expect(count(note, 'noteEmbed')).toBe(2);
		expect(note.assets).toEqual([]);
	});

	it('preserves external HTTPS images verbatim and converts HTTP images to links', () => {
		const httpsImage = '![x]( <https://e.com/a(1).png> "Title" )';
		const r = run(`${httpsImage}\n`);
		expect(r.markdown).toContain(`\n${httpsImage}\n`);
		expect(r.degradations).not.toHaveProperty('externalImage');
		expect(r.assets).toEqual([]);
		expect(run('![x|200](http://e.com/a.png)\n').markdown).toContain('\n[x](http://e.com/a.png)\n');
		expect(run('![](https://e.com/a.png)\n').markdown).toContain('![](https://e.com/a.png)');
	});

	it('treats other protocols and root-relative targets as missing', () => {
		const r = run('![a](file:///tmp/a.png) ![b](/abs/b.png) ![c](data:image/png;base64,AAAA)\n');
		expect(count(r, 'missingEmbed')).toBe(3);
		expect(r.assets).toEqual([]);
		expect(r.markdown).not.toContain('![');
	});

	it('resolves markdown images with a decoded path and angle brackets', () => {
		const r = run('![alt](my%20file.png) ![alt](<my file.png>) ![alt|120](a.png)\n');
		expect(r.assets.map((a) => a.vaultPath)).toEqual(['my file.png', 'attachments/a.png']);
		expect(r.markdown).toContain(`![my file.png](${PENDING}/0) ![my file.png](${PENDING}/0) ![a.png](${PENDING}/1)`);
		expect(count(r, 'imageSize')).toBe(1);
		expectHrefsMatchAssets(r);
		expect(run('![x](100%.png)\n').markdown).toContain('100%.png');
	});

	it('does not touch unreferenced files, code, comments or escaped embeds', () => {
		expect(run('nothing here\n').assets).toEqual([]);

		const fenced = run('```\n![[a.png]]\n```\n');
		expect(fenced.assets).toEqual([]);
		expect(fenced.markdown).toContain('![[a.png]]');

		const inline = run('use `![[a.png]]` here\n');
		expect(inline.assets).toEqual([]);
		expect(inline.markdown).toContain('`![[a.png]]`');

		const commented = run('a %%![[a.png]]%% b <!-- ![x](a.png) -->\n![[v.mp4]] %%![[v.mp4]]%%\n');
		expect(commented.assets.map((a) => a.fileName)).toEqual(['v.mp4']);
		expect(commented.markdown).not.toContain('a.png');

		const escaped = run('\\![[a.png]]\n');
		expect(escaped.assets).toEqual([]);
		expect(escaped.markdown).toContain('\\![[a.png]]');
	});

	it('shields generated Markdown from math and highlight handling', () => {
		const r = run('![[$x$ and $y$.png]] ![[==hl==.png]] ==x==\n');
		expect(r.markdown).toContain('![$x$ and $y$.png](');
		expect(r.markdown).toContain('![==hl==.png](');
		expect(r.markdown).toMatch(/\) x\n$/);
		expect(count(r, 'math')).toBe(0);
		expect(count(r, 'highlight')).toBe(1);
		expectHrefsMatchAssets(r);
	});
});

describe('convertEmbeds', () => {
	it('returns the converted line and the media to place after the paragraph', () => {
		const assets = new AssetRegistry(NONCE);
		const counts: DegradationKind[] = [];
		const out = convertEmbeds('x ![[v.mp4]] y', { resolver, assets, count: (kind) => counts.push(kind) });
		expect(out.line).toBe('x  y');
		expect(out.trailing).toEqual([`[v.mp4](${PENDING}/0)`]);
		expect(counts).toEqual(['mediaSplit']);
		expect(assets.list()).toHaveLength(1);
	});
});

describe('AssetRegistry', () => {
	it('registers each vault path once in first-use order', () => {
		const registry = new AssetRegistry(NONCE);
		const first = resolved('dir1/x.png');
		const a = registry.add(first, 'image');
		const b = registry.add(resolved('dir2/x.png'), 'image');
		const c = registry.add(resolved('dir3/x.png'), 'image');
		expect(registry.add(first, 'image')).toBe(a);
		expect([a.placeholder, b.placeholder, c.placeholder]).toEqual([`${PENDING}/0`, `${PENDING}/1`, `${PENDING}/2`]);
		expect(registry.list()).toEqual([a, b, c]);
	});
});

describe('media types', () => {
	it('classifies the Hub media extensions', () => {
		for (const ext of 'apng avif bmp gif heic heif ico jfif jpe jpeg jpg pjp pjpeg png svg tif tiff webp'.split(' ')) {
			expect(assetKind(ext)).toBe('image');
			expect(contentTypeFor(ext)).toMatch(/^image\//);
		}
		for (const ext of '3g2 3gp avi m1v m2ts m2v m4v mkv mov mp2t mp4 mpeg mpg ogv qt webm'.split(' ')) {
			expect(assetKind(ext)).toBe('video');
			expect(contentTypeFor(ext)).toMatch(/^video\//);
		}
		for (const ext of 'aac aif aiff flac m3u m4a mp3 oga ogg opus wav weba'.split(' ')) {
			expect(assetKind(ext)).toBe('audio');
			expect(contentTypeFor(ext)).toMatch(/^audio\//);
		}
	});

	it('knows exact content types and rejects other extensions', () => {
		expect(contentTypeFor('png')).toBe('image/png');
		expect(contentTypeFor('svg')).toBe('image/svg+xml');
		expect(contentTypeFor('ico')).toBe('image/vnd.microsoft.icon');
		expect(contentTypeFor('mp4')).toBe('video/mp4');
		expect(contentTypeFor('mp3')).toBe('audio/mpeg');
		expect(contentTypeFor('PNG')).toBe('image/png');
		expect(assetKind('PNG')).toBe('image');
		expect(assetKind('pdf')).toBeNull();
		expect(contentTypeFor('pdf')).toBeNull();
		expect(assetKind('md')).toBeNull();
		expect(assetKind('')).toBeNull();
	});
});

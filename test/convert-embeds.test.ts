import { describe, expect, it } from 'vitest';
import { convertNote } from '../src/convert';
import { AssetRegistry, markdownHref, syntheticPath } from '../src/convert/assets';
import { convertEmbeds } from '../src/convert/embeds';
import { assetKind, contentTypeFor } from '../src/convert/media-types';
import type { ConvertResult, DegradationKind, LinkResolver, ResolvedFile } from '../src/convert/types';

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
	return convertNote({ text, fileBasename: 'note', properties: {}, resolver });
}

function count(r: ConvertResult, kind: DegradationKind): number {
	return r.degradations[kind] ?? 0;
}

/** Every `](assets/…)` href in the Markdown, decoded segment by segment like the Hub does. */
function decodedHrefs(markdown: string): string[] {
	return [...markdown.matchAll(/\]\((assets\/[^)\s]*)\)/g)].map((m) =>
		(m[1] ?? '')
			.split('/')
			.map((segment) => decodeURIComponent(segment))
			.join('/'),
	);
}

function expectHrefsMatchAssets(r: ConvertResult) {
	expect(new Set(decodedHrefs(r.markdown))).toEqual(new Set(r.assets.map((a) => a.path)));
}

describe('convertNote embeds', () => {
	it('registers one asset for repeated images and counts image sizes', () => {
		const r = run('![[a.png|300]]\n\n![[a.png]]\n');
		expect(r.assets).toHaveLength(1);
		expect(r.markdown).toMatch(/!\[a\.png\]\(assets\/[0-9a-f]{8}-a\.png\)/);
		expect(count(r, 'imageSize')).toBe(1);
		expect(r.assets[0]).toMatchObject({ vaultPath: 'attachments/a.png', fileName: 'a.png', kind: 'image' });
		expectHrefsMatchAssets(r);
	});

	it('gives same-named files in different folders different paths', () => {
		const r = run('![[dir1/x.png]] ![[dir2/x.png]]\n');
		expect(r.assets).toHaveLength(2);
		expect(r.assets[0]?.path).not.toBe(r.assets[1]?.path);
		expect(r.assets.map((a) => a.fileName)).toEqual(['x.png', 'x.png']);
		expectHrefsMatchAssets(r);
	});

	it('keeps size and alias parts out of the output', () => {
		const r = run('![[a.png|alt text|300x200]] ![[a.png|just alias]]\n');
		expect(r.markdown).toMatch(/!\[a\.png\]\(assets\/[0-9a-f]{8}-a\.png\) !\[a\.png\]\(assets\/[0-9a-f]{8}-a\.png\)\n$/);
		expect(count(r, 'imageSize')).toBe(1);
	});

	it('resolves an embed with a subpath through the file name part', () => {
		const r = run('![[doc.pdf#page=2]]\n');
		expect(r.markdown).toContain('doc.pdf');
		expect(count(r, 'unsupportedEmbed')).toBe(1);
		expect(r.assets).toEqual([]);
	});

	it('makes a safe synthetic path and encodes the href per segment', () => {
		const r = run('![[My #1: photo?.png]]\n');
		const asset = r.assets[0];
		expect(asset?.path).toMatch(/^assets\/[0-9a-f]{8}-My -1- photo-\.png$/);
		expect(asset?.fileName).toBe('My #1: photo?.png');
		const hash = asset?.path.slice('assets/'.length, 'assets/'.length + 8);
		expect(r.markdown).toContain(`](assets/${encodeURIComponent(`${hash}-My -1- photo-.png`)})`);
		expectHrefsMatchAssets(r);
	});

	it('writes hrefs whose decoded segments equal the asset path for awkward names', () => {
		const r = run('![x](a[1].png) ![[photo (1).png]] ![[my file.png]]\n');
		expect(r.assets).toHaveLength(3);
		expect(r.markdown).toContain('![a\\[1\\].png](');
		expect(r.markdown).toContain('](assets/7a340d48-photo%20%281%29.png)');
		for (const m of r.markdown.matchAll(/\]\((assets\/[^)]*)\)/g)) expect(m[1]).not.toMatch(/[ ()[\]]/);
		expectHrefsMatchAssets(r);
	});

	it('splits inline video out of its paragraph', () => {
		const v = run('see ![[v.mp4]] here\n');
		expect(v.markdown).toMatch(/\nsee {2}here\n\n\[v\.mp4\]\(assets\/[0-9a-f]{8}-v\.mp4\)\n$/);
		expect(v.assets[0]).toMatchObject({ kind: 'video', fileName: 'v.mp4' });
		expect(count(v, 'mediaSplit')).toBe(1);
		expectHrefsMatchAssets(v);
	});

	it('puts split media after the whole paragraph, before the next one', () => {
		const r = run('one ![[v.mp4]]\ntwo ![[song.mp3]]\n\nnext\n');
		expect(r.markdown).toMatch(
			/\none \ntwo \n\n\[v\.mp4\]\(assets\/[0-9a-f]{8}-v\.mp4\)\n\n\[song\.mp3\]\(assets\/[0-9a-f]{8}-song\.mp3\)\n\nnext\n$/,
		);
		expect(count(r, 'mediaSplit')).toBe(2);
		expect(r.assets.map((a) => a.kind)).toEqual(['video', 'audio']);
	});

	it('replaces a line holding only media in place with blank lines around it', () => {
		const r = run('before\n![[v.mp4]]\nafter\n');
		expect(r.markdown).toMatch(/\nbefore\n\n\[v\.mp4\]\(assets\/[0-9a-f]{8}-v\.mp4\)\n\nafter\n$/);
		expect(count(r, 'mediaSplit')).toBe(0);
		const spaced = run('  ![[song.mp3]]  \n');
		expect(spaced.markdown).toMatch(/\n\[song\.mp3\]\(assets\/[0-9a-f]{8}-song\.mp3\)\n$/);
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

	it('turns external images into links', () => {
		const r = run('![x](https://e.com/a.png)\n');
		expect(r.markdown).toContain('[x](https://e.com/a.png)');
		expect(r.markdown).not.toContain('![x]');
		expect(count(r, 'externalImage')).toBe(1);
		expect(r.assets).toEqual([]);
		expect(run('![x|200](http://e.com/a.png)\n').markdown).toContain('\n[x](http://e.com/a.png)\n');
		expect(run('![](https://e.com/a.png)\n').markdown).toContain('[https://e.com/a.png](https://e.com/a.png)');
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
		expect(r.markdown.match(/!\[[^\]]*\]\(assets\//g)).toHaveLength(3);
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
		const assets = new AssetRegistry();
		const counts: DegradationKind[] = [];
		const out = convertEmbeds('x ![[v.mp4]] y', { resolver, assets, count: (kind) => counts.push(kind) });
		expect(out.line).toBe('x  y');
		expect(out.trailing).toEqual([expect.stringMatching(/^\[v\.mp4\]\(assets\/[0-9a-f]{8}-v\.mp4\)$/)]);
		expect(counts).toEqual(['mediaSplit']);
		expect(assets.list()).toHaveLength(1);
	});
});

describe('assets', () => {
	it('hashes the UTF-8 bytes of the vault path with FNV-1a 32', () => {
		expect(syntheticPath('', 'x.png')).toBe('assets/811c9dc5-x.png');
		expect(syntheticPath('a', 'x.png')).toBe('assets/e40c292c-x.png');
		expect(syntheticPath('foobar', 'x.png')).toBe('assets/bf9cf968-x.png');
		expect(syntheticPath('\u00e9', 'x.png')).toBe('assets/1e9de8c1-x.png');
		expect(syntheticPath('\u{1f600}', 'x.png')).toBe('assets/33a29608-x.png');
	});

	it('zero-pads the hash to 8 digits', () => {
		for (let i = 0; i < 2000; i++) {
			expect(syntheticPath(`p${i}`, 'x.png')).toMatch(/^assets\/[0-9a-f]{8}-x\.png$/);
		}
	});

	it('sanitises the file name', () => {
		const name = (fileName: string) => syntheticPath('v', fileName).slice('assets/XXXXXXXX-'.length);
		expect(name('a\\b/c:d?e#f%g.png')).toBe('a-b-c-d-e-f-g.png');
		expect(name('tab\there\u0000\u007f.png')).toBe('tab-here--.png');
		expect(name('..hidden.png')).toBe('hidden.png');
		expect(name('...')).toBe('file');
		expect(name('')).toBe('file');
		expect(name('sp ace [1] (2).png')).toBe('sp ace [1] (2).png');
		expect(name('lone\ud800.png')).toBe('lone-.png');
		expect(name('\u4e2d\u6587.png')).toBe('\u4e2d\u6587.png');
	});

	it('encodes every segment of the href and decodes back to the path', () => {
		expect(markdownHref('assets/ab12cd34-a b.png')).toBe('assets/ab12cd34-a%20b.png');
		for (const fileName of ['a (1).png', "it's!*.png", '\u4e2d\u6587 [x].png', 'a%b.png']) {
			const path = syntheticPath('v', fileName);
			const href = markdownHref(path);
			expect(href).not.toMatch(/[ ()[\]!'*]/);
			expect(href.split('/').map((s) => decodeURIComponent(s)).join('/')).toBe(path);
		}
	});

	// Found offline: these three vault paths all have the FNV-1a hash ead4302d.
	const COLLIDING = ['c6261303', 'c10283001', 'c11755088'] as const;

	it('registers a vault path once and numbers colliding paths', () => {
		const file = (vaultPath: string): ResolvedFile => ({ vaultPath, name: 'x.png', extension: 'png' });
		expect(COLLIDING.map((p) => syntheticPath(p, 'x.png'))).toEqual(Array<string>(3).fill('assets/ead4302d-x.png'));

		const registry = new AssetRegistry();
		const a = registry.add(file(COLLIDING[0]), 'image');
		const b = registry.add(file(COLLIDING[1]), 'image');
		const c = registry.add(file(COLLIDING[2]), 'image');
		expect(registry.add(file(COLLIDING[0]), 'image')).toBe(a);
		expect([a.path, b.path, c.path]).toEqual([
			'assets/ead4302d-x.png',
			'assets/ead4302d-x-2.png',
			'assets/ead4302d-x-3.png',
		]);
		expect(registry.list()).toEqual([a, b, c]);
	});

	it('numbers collisions at the end of names without an extension', () => {
		const registry = new AssetRegistry();
		const a = registry.add({ vaultPath: COLLIDING[0], name: 'noext', extension: '' }, 'image');
		const b = registry.add({ vaultPath: COLLIDING[1], name: 'noext', extension: '' }, 'image');
		expect(a.path).toBe('assets/ead4302d-noext');
		expect(b.path).toBe('assets/ead4302d-noext-2');
	});

	it('numbers collisions of names whose only dot is a leading one', () => {
		const registry = new AssetRegistry();
		registry.add({ vaultPath: COLLIDING[0], name: '.hidden', extension: '' }, 'image');
		const b = registry.add({ vaultPath: COLLIDING[1], name: '.hidden', extension: '' }, 'image');
		expect(b.path).toBe('assets/ead4302d-hidden-2');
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

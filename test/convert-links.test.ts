import { describe, expect, it } from 'vitest';
import { convertNote } from '../src/convert';
import { convertLinks } from '../src/convert/links';
import type { ConvertResult, DegradationKind, LinkResolver, ResolvedFile, ResolvedNote } from '../src/convert/types';

const URL_PUB = 'https://p.picgo.app/p/abc/1';

const NOTES: Record<string, ResolvedNote> = {
	Pub: { vaultPath: 'Pub.md', publishedUrl: URL_PUB },
	'sub/Pub.md': { vaultPath: 'sub/Pub.md', publishedUrl: URL_PUB },
	'sub/My Note.md': { vaultPath: 'sub/My Note.md', publishedUrl: 'https://p.picgo.app/p/my/2' },
	'Pub.md': { vaultPath: 'Pub.md', publishedUrl: URL_PUB },
	Local: { vaultPath: 'Local.md', publishedUrl: null },
	'Local.md': { vaultPath: 'Local.md', publishedUrl: null },
	Weird: { vaultPath: 'Weird.md', publishedUrl: 'https://p.picgo.app/p/w (1)' },
};

const FILES: Record<string, ResolvedFile> = {
	Pub: { vaultPath: 'Pub.md', name: 'Pub', extension: 'md' },
	'Pub.md': { vaultPath: 'Pub.md', name: 'Pub', extension: 'md' },
	Local: { vaultPath: 'Local.md', name: 'Local', extension: 'md' },
};

function makeResolver(calls: string[] = []): LinkResolver {
	return {
		file: (linkpath) => FILES[linkpath] ?? null,
		note: (linkpath) => {
			calls.push(linkpath);
			return NOTES[linkpath] ?? null;
		},
	};
}

function run(text: string, calls: string[] = []): ConvertResult {
	return convertNote({ text, fileBasename: 'note', properties: {}, resolver: makeResolver(calls), nonce: '0123456789abcdef' });
}

function conv(text: string): string {
	return run(text).markdown;
}

function count(r: ConvertResult, kind: DegradationKind): number {
	return r.degradations[kind] ?? 0;
}

describe('convertNote links', () => {
	it('turns published wikilinks into links and unpublished ones into text', () => {
		expect(conv('See [[Pub|here]] and [[Draft#Sec]] and [[Pub#Sec]]')).toContain(
			`See [here](${URL_PUB}) and Draft and [Pub](${URL_PUB})`,
		);
	});

	it('degrades unknown note, non-note target and unpublished note to their text', () => {
		const r = run('a [[Draft]] [[Local|shown]] [[pic.png]] [[Draft|alias]]\n');
		expect(r.markdown).toContain('a Draft shown pic.png alias\n');
		expect(count(r, 'unpublishedLink')).toBe(4);
	});

	it('turns a link to the same note into its heading text', () => {
		const r = run('go [[#Heading]] and [[#Heading|alias]] and [[#^abc123]]\n');
		expect(r.markdown).toContain('go Heading and alias and abc123\n');
		expect(count(r, 'headingLink')).toBe(3);
		expect(r.unpublishedNotes).toEqual([]);
		expect(count(r, 'unpublishedLink')).toBe(0);
	});

	it('counts other-protocol and unpublished links as in the brief', () => {
		const r = convertNote({
			text: 'a [[Draft]] [m](mailto:a@b.c) [o](obsidian://open?x)\n',
			fileBasename: 'note',
			properties: {},
			resolver: makeResolver(),
			nonce: '0123456789abcdef',
		});
		expect(r.degradations).toMatchObject({ unpublishedLink: 1, otherProtocolLink: 2 });
		expect(conv('[x](Draft.md) [m](mailto:a@b.c) [o](obsidian://open?x)')).toContain('x m o');
	});

	it('reads the Obsidian table form [[n\\|alias]] with the pipe unescaped', () => {
		const calls: string[] = [];
		const r = run('| a | b |\n| - | - |\n| [[Pub\\|Alias]] | [[Draft\\|Other]] |\n', calls);
		expect(r.markdown).toContain(`| [Alias](${URL_PUB}) | Other |`);
		expect(calls).toEqual(['Pub', 'Draft']);
		expect(count(r, 'unpublishedLink')).toBe(1);
	});

	it('passes the link path as typed (without #subpath) to resolver.note for wikilinks', () => {
		const calls: string[] = [];
		run('[[sub/Pub.md#H|x]] [[Pub#^id]] [[ Pub ]]\n', calls);
		expect(calls).toEqual(['sub/Pub.md', 'Pub', 'Pub']);
	});

	it('handles markdown links to vault notes: decoded path with extension, no anchor', () => {
		const calls: string[] = [];
		const r = run('[a](sub/My%20Note.md#Part) [b](Pub.md) [c](<sub/Pub.md>) [d](Local.md) [e](Nope.md)\n', calls);
		expect(r.markdown).toContain(
			'[a](https://p.picgo.app/p/my/2) [b](https://p.picgo.app/p/abc/1) [c](https://p.picgo.app/p/abc/1) d e\n',
		);
		expect(calls).toEqual(['sub/My Note.md', 'Pub.md', 'sub/Pub.md', 'Local.md', 'Nope.md']);
		expect(count(r, 'unpublishedLink')).toBe(2);
	});

	it('falls back to the raw path when decoding fails', () => {
		const calls: string[] = [];
		run('[a](bad%E0%A4%A.md)\n', calls);
		expect(calls).toEqual(['bad%E0%A4%A.md']);
	});

	it('keeps only the text of relative non-note targets and counts them as other protocol', () => {
		const r = run('[x](a.pdf) [y](folder/b.png#p) [z](//cdn.example/x.md) [e]()\n');
		expect(r.markdown).toContain('x y z e\n');
		expect(count(r, 'otherProtocolLink')).toBe(4);
		expect(count(r, 'unpublishedLink')).toBe(0);
	});

	it('leaves http(s) links, page anchors and tags untouched', () => {
		const text = '[a](https://x.com/p?q=1) [b](HTTP://x.com) [c](#some-heading) #tag and #a/b\n';
		const r = run(text);
		expect(r.markdown).toContain(text);
		expect(r.degradations).toEqual({});
	});

	it('leaves images and escaped links alone', () => {
		expect(conv('\\![[Pub]] \\[[Pub]] \\\\[[Pub]] \\[x](a.pdf)\n')).toContain(
			`\\![[Pub]] \\[[Pub]] \\\\[Pub](${URL_PUB}) \\[x](a.pdf)\n`,
		);
	});

	it('turns a note embed into a link through the link step', () => {
		const r = run('before ![[Pub]] and ![[Local]] and ![x](Pub.md)\n');
		expect(r.markdown).toContain(`before [Pub](${URL_PUB}) and Local and [Pub](${URL_PUB})\n`);
		expect(count(r, 'noteEmbed')).toBe(3);
		expect(count(r, 'unpublishedLink')).toBe(1);
	});

	it('counts a note embed once and links it', () => {
		const r = run('![[Pub]]\n');
		expect(count(r, 'noteEmbed')).toBe(1);
		expect(r.markdown).toBe(`---\npicgo-client: obsidian\n---\n[Pub](${URL_PUB})\n`);
	});

	it('does not touch code or comments', () => {
		const r = run('`[[Pub]]` and %%[[Pub]]%% and\n```\n[[Pub]] [x](a.pdf)\n```\n');
		expect(r.markdown).toContain('`[[Pub]]` and  and\n```\n[[Pub]] [x](a.pdf)\n```\n');
		expect(count(r, 'otherProtocolLink')).toBe(0);
	});

	it('hides wikilink output from the later steps and percent-encodes odd characters in the url', () => {
		const r = run('[[Weird|a_b]] ==hot== [[Pub|==x==]] [[Draft|$a$ and $b$]]\n');
		expect(r.markdown).toContain(
			'[a_b](https://p.picgo.app/p/w%20%281%29) hot [==x==](https://p.picgo.app/p/abc/1) $a$ and $b$\n',
		);
		expect(count(r, 'highlight')).toBe(1);
		expect(count(r, 'math')).toBe(0);
	});

	it('lets the later steps work on the text of a markdown link but not on its url', () => {
		const r = run('[==hot==](Pub.md) and [==cold==](Nope.md)\n');
		expect(r.markdown).toContain(`[hot](${URL_PUB}) and cold\n`);
	});

	it('only links to http(s) urls', () => {
		const resolver: LinkResolver = {
			file: () => null,
			note: () => ({ vaultPath: 'X.md', publishedUrl: 'javascript:alert(1)' }),
		};
		const r = convertNote({ text: '[[X]] [y](X.md)\n', fileBasename: 'n', properties: {}, resolver, nonce: '0123456789abcdef' });
		expect(r.markdown).toContain('X y\n');
		expect(count(r, 'unpublishedLink')).toBe(2);
	});

	it('keeps links inside list items and quotes', () => {
		expect(conv('- [[Pub]]\n> [[Draft]]\n')).toContain(`- [Pub](${URL_PUB})\n> Draft\n`);
	});
});

describe('convertLinks', () => {
	it('works on one line without a stash', () => {
		const kinds: DegradationKind[] = [];
		const out = convertLinks('x [[Pub]] [[Draft]]', {
			resolver: makeResolver(),
			count: (kind: DegradationKind) => {
				kinds.push(kind);
			},
		});
		expect(out).toBe(`x [Pub](${URL_PUB}) Draft`);
		expect(kinds).toEqual(['unpublishedLink']);
	});

	it('lists each unpublished linked note once, in order, without .md', () => {
		const r = run('[[PicGo]] [[Draft|alias]] [x](Notes/Plan.md) [[PicGo#Part]] [[Draft.md]] [[#Local]]\n');
		expect(r.unpublishedNotes).toEqual(['PicGo', 'Draft', 'Notes/Plan']);
		expect(count(r, 'unpublishedLink')).toBe(5);
		expect(count(r, 'headingLink')).toBe(1);
	});
});

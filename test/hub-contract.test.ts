import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { convertNote } from '../src/convert';
import type { ConvertResult, LinkResolver, ResolvedFile, ResolvedNote } from '../src/convert/types';

/**
 * Contract test against the real page compiler of the PicGo Hub repository. It only runs when
 * `PICGO_HUB_DIR` points at a Hub checkout with installed dependencies; there is no default path.
 */
const hubDir = process.env.PICGO_HUB_DIR;
const compilerPath = hubDir ? join(hubDir, 'packages/shared/src/page-markdown.ts') : '';
const hubAvailable = Boolean(hubDir) && existsSync(compilerPath);

interface PageAssetReference {
	path: string;
	kind: string;
}
interface HubCompiler {
	compilePageMarkdown(markdown: string): unknown;
	readPageSourceAssets(markdown: string): { suggestedTitle: string; references: PageAssetReference[] };
}

function file(vaultPath: string): ResolvedFile {
	const name = vaultPath.slice(vaultPath.lastIndexOf('/') + 1);
	const dot = name.lastIndexOf('.');
	return { vaultPath, name, extension: dot === -1 ? '' : name.slice(dot + 1).toLowerCase() };
}

/** Link text as typed in `kitchen-sink.md` -> vault path of the file it resolves to. */
const FILES: Record<string, string> = {
	'img.png': 'attachments/img.png',
	'dir1/x.png': 'dir1/x.png',
	'dir2/x.png': 'dir2/x.png',
	'with space.png': 'pics/with space.png',
	'hash#name.png': 'pics/hash#name.png',
	'what?.png': 'pics/what?.png',
	'colon:name.png': 'pics/colon:name.png',
	'100%.png': 'pics/100%.png',
	'bracket[1].png': 'pics/bracket[1].png',
	'all in: one #? 100% [x] (y) 中文 😀.png': 'pics/all in: one #? 100% [x] (y) 中文 😀.png',
	'all in: one #? 100% (y) 中文 😀.png': 'pics/all in: one #? 100% (y) 中文 😀.png',
	'paren (1).png': 'pics/paren (1).png',
	'中文图片.png': 'pics/中文图片.png',
	'emoji 😀.png': 'pics/emoji 😀.png',
	'%E4%B8%AD.png': 'pics/%E4%B8%AD.png',
	'pics/relative.png': 'pics/relative.png',
	'./pics/shot#1.png': 'pics/shot#1.png',
	'pics/shot#1.png': 'pics/shot#1.png',
	'pics/what?.png': 'pics/what?.png',
	'pics/colon:name.png': 'pics/colon:name.png',
	'a b.png': 'a b.png',
	'v.mp4': 'media/v.mp4',
	'a.mp3': 'media/a.mp3',
	'doc.pdf': 'docs/doc.pdf',
	某笔记: '某笔记.md',
};

const NOTES: Record<string, ResolvedNote> = {
	已发布笔记: { vaultPath: '已发布笔记.md', publishedUrl: 'https://picgo.app/p/published-1' },
	'Note.md': { vaultPath: 'Note.md', publishedUrl: 'https://picgo.app/p/note-2' },
};

const resolver: LinkResolver = {
	file: (linkpath) => (FILES[linkpath] ? file(FILES[linkpath]) : null),
	note: (linkpath) => NOTES[linkpath] ?? null,
};

const kitchenSink = readFileSync(new URL('./fixtures/kitchen-sink.md', import.meta.url), 'utf8');

function convertKitchenSink(): ConvertResult {
	return convertNote({
		text: kitchenSink,
		fileBasename: 'kitchen-sink',
		properties: {
			title: 'Kitchen sink',
			secret: 'PRIVATE-PROPERTY-VALUE',
			tags: ['private-tag', 'another'],
			lang: 'zh',
			template: 'reading',
			font: 'mono',
			outline: false,
		},
		resolver,
		nonce: '0123456789abcdef',
	});
}

function pairs(items: { path: string; kind: string }[]): string[] {
	return items.map((item) => `${item.kind} ${item.path}`).sort();
}

describe.skipIf(!hubAvailable)('Hub page compiler contract', () => {
	let hub: HubCompiler;
	let result: ConvertResult;

	beforeAll(async () => {
		// eslint-disable-next-line no-unsanitized/method -- test only; the path comes from the developer's own PICGO_HUB_DIR
		hub = (await import(/* @vite-ignore */ pathToFileURL(compilerPath).href)) as HubCompiler;
		result = convertKitchenSink();
	});

	it('converts the kitchen sink note into Markdown the Hub accepts', () => {
		expect(() => hub.compilePageMarkdown(result.markdown)).not.toThrow();
	});

	it('references exactly the assets the converter reports, with the same kinds', () => {
		const { references } = hub.readPageSourceAssets(result.markdown);
		expect(pairs(references)).toEqual(pairs(result.assets.map(({ kind, placeholder }) => ({ kind, path: placeholder }))));
		expect(new Set(result.assets.map((asset) => asset.placeholder)).size).toBe(result.assets.length);
		expect(result.assets.length).toBeGreaterThan(10);
		expect(new Set(result.assets.map((asset) => asset.kind))).toEqual(new Set(['image', 'video', 'audio']));
	});

	it('registers every awkward file name and none of the unsupported or missing files', () => {
		const names = result.assets.map((asset) => asset.fileName);
		for (const name of [
			'with space.png',
			'hash#name.png',
			'what?.png',
			'colon:name.png',
			'100%.png',
			'bracket[1].png',
			'paren (1).png',
			'中文图片.png',
			'emoji 😀.png',
			'all in: one #? 100% [x] (y) 中文 😀.png',
			'a b.png',
			'v.mp4',
			'a.mp3',
		]) {
			expect(names).toContain(name);
		}
		expect(names.filter((name) => name === 'x.png')).toHaveLength(2);
		expect(names).toContain('shot#1.png');
		expect(names).not.toContain('doc.pdf');
		expect(names.filter((name) => name === 'img.png')).toHaveLength(1);
	});

	it('keeps private properties and comments out of the page', () => {
		for (const secret of [
			'PRIVATE-PROPERTY-VALUE',
			'private-tag',
			'INLINE-COMMENT-SECRET',
			'BLOCK-COMMENT-SECRET',
			'HTML-COMMENT-SECRET',
		]) {
			expect(result.markdown).not.toContain(secret);
		}
		expect(result.markdown.startsWith('---\nlang: "zh"\ntemplate: "reading"\nfont: "mono"\noutline: false\npicgo-client: obsidian\n---\n')).toBe(true);
	});

	it('leaves no link to another protocol in the compiled document', () => {
		const serialized = JSON.stringify(hub.compilePageMarkdown(result.markdown));
		expect(serialized).not.toContain('obsidian://');
		expect(serialized).not.toContain('mailto:');
		// The Hub drops every non-http(s) href, so the compiled document cannot prove the converter did its job.
		expect(result.markdown).not.toContain('](obsidian://');
		expect(result.markdown).not.toContain('](mailto:');
		expect(result.markdown).toContain('- Mail: m\n');
		expect(result.markdown).toContain('- Obsidian: o\n');
		expect(result.markdown).toContain('| [Alias](https://picgo.app/p/published-1) | Other |');
		expect(serialized).toContain('https://picgo.app/p/published-1');
	});

	it('shows the Hub the same page options and keeps code untouched', () => {
		const document = hub.compilePageMarkdown(result.markdown) as {
			lang?: string;
			template?: string;
			font?: string;
			hideOutline?: boolean;
		};
		expect(document.lang).toBe('zh');
		expect(document.template).toBe('reading');
		expect(document.font).toBe('mono');
		expect(document.hideOutline).toBe(true);
		expect(result.markdown).toContain('// CODE-KEEP %%not a comment%% and ![[img.png]] and ==not highlight==');
	});
});

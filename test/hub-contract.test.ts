import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { convertNote } from '../src/convert';
import { findPlaceholders, replacePlaceholders } from '../src/convert/placeholders';
import type { ConvertResult, LinkResolver, ResolvedFile, ResolvedNote } from '../src/convert/types';

/**
 * Contract test against the real PicGo Hub page compiler. Set `PICGO_HUB_DIR`
 * to a Hub checkout with installed dependencies to enable it.
 */
const hubDir = process.env.PICGO_HUB_DIR;
const compilerPath = hubDir ? join(hubDir, 'packages/shared/src/page-markdown.ts') : '';

interface HubDocument {
	nodes: unknown[];
	lang?: string;
	template?: string;
	font?: string;
	hideOutline?: boolean;
}
interface HubCompiler {
	compilePageMarkdown(markdown: string): HubDocument;
	readPageMarkdownMediaUrls(markdown: string): string[];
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
const nonce = '0123456789abcdef';
// The original HTTPS image and web links, plus the two page URLs supplied by the resolver.
const existingUrls = [
	'https://example.com/pic.png',
	'https://example.com/==token==',
	'https://example.com/path?q=1',
	'https://picgo.app/p/published-1',
	'https://picgo.app/p/note-2',
];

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
		nonce,
	});
}

describe.skipIf(!hubDir)('Hub page compiler contract', () => {
	let hub: HubCompiler;
	let result: ConvertResult;
	let mediaUrls: Map<string, string>;
	let replacedMarkdown: string;

	beforeAll(async () => {
		// eslint-disable-next-line no-unsanitized/method -- test only; the path comes from the developer's own PICGO_HUB_DIR
		hub = (await import(/* @vite-ignore */ pathToFileURL(compilerPath).href)) as HubCompiler;
		result = convertKitchenSink();
		mediaUrls = new Map(result.assets.map(({ placeholder, fileName }, index) => [
			placeholder,
			`https://media.example/${index}.${file(fileName).extension}`,
		]));
		replacedMarkdown = replacePlaceholders(result.markdown, mediaUrls);
	});

	it('converts the kitchen sink note into Markdown the Hub accepts after URL substitution', () => {
		expect(findPlaceholders(replacedMarkdown, nonce)).toEqual([]);
		const { nodes } = hub.compilePageMarkdown(replacedMarkdown);
		expect(hub.readPageMarkdownMediaUrls(replacedMarkdown).sort()).toEqual([...mediaUrls.values(), ...existingUrls].sort());
		for (const { placeholder, kind, vaultPath } of result.assets) {
			expect(nodes, vaultPath).toContainEqual(expect.objectContaining({
				type: 'media', kind, src: mediaUrls.get(placeholder),
			}));
		}
	});

	it.each([
		['an Obsidian comment', ' "相机 `命令 %%SECRET%%`"'],
		['an HTML comment', ' "相机 `命令 <!--SECRET-->`"'],
		['a continuation title comment', '\n  \'相机 `命令 %%SECRET%%`\''],
		['a multiline title comment', ' (相机 \\(命令\n  `命令 <!--SECRET-->`)'],
	])('renders the reference image without %s in the Hub document', (_form, title) => {
		const { markdown } = convertNote({
			text: `![照片][r]\n\n[r]: https://e.example/a.png${title}\n`,
			fileBasename: 'reference-image', properties: {}, resolver, nonce,
		});
		const document = hub.compilePageMarkdown(markdown);
		expect(document.nodes).toContainEqual(expect.objectContaining({
			type: 'media', kind: 'image', src: 'https://e.example/a.png',
		}));
		expect(JSON.stringify(document)).not.toContain('SECRET');
	});

	it('reads only attachment placeholders and existing HTTPS URLs before substitution', () => {
		const localImagePath = './contract-local.png';
		// Bypass the converter so the Hub sees a real relative image target.
		const markdown = `${result.markdown}\n\n![local probe](${localImagePath})\n`;
		const { nodes } = hub.compilePageMarkdown(markdown);
		expect(nodes).not.toContainEqual(expect.objectContaining({ type: 'media', src: localImagePath }));
		expect(nodes).toContainEqual(expect.objectContaining({ type: 'text', value: 'local probe' }));

		const placeholders = result.assets.map((asset) => asset.placeholder);
		expect(hub.readPageMarkdownMediaUrls(markdown).sort()).toEqual([...placeholders, ...existingUrls].sort());
		expect(new Set(placeholders).size).toBe(result.assets.length);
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
		const serialized = JSON.stringify(hub.compilePageMarkdown(replacedMarkdown));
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
		const document = hub.compilePageMarkdown(replacedMarkdown);
		expect(document.lang).toBe('zh');
		expect(document.template).toBe('reading');
		expect(document.font).toBe('mono');
		expect(document.hideOutline).toBe(true);
		expect(result.markdown).toContain('// CODE-KEEP %%not a comment%% and ![[img.png]] and ==not highlight==');
	});

	it('gives the Hub an inferred language and a plain-text title heading', () => {
		const page = convertNote({
			text: '正文第一段，没有标题。\n\n## 小节\n',
			fileBasename: 'PicGo 2.4.x *版本* [更新] <相关> #1',
			properties: {},
			resolver,
			nonce,
			pageDefaults: { obsidianLanguage: 'en' },
		});
		const document = hub.compilePageMarkdown(page.markdown);
		expect(document.lang).toBe('zh-CN');
		const serialized = JSON.stringify(document.nodes);
		expect(serialized).toContain('"tag":"h1"');
		expect(serialized).toContain('PicGo 2.4.x *版本* [更新] <相关> #1');
	});

	it('keeps a note that starts with a level-two title as it is, and titles one that does not', () => {
		const convert = (text: string) =>
			convertNote({ text, fileBasename: '发布说明', properties: {}, resolver, nonce, pageDefaults: { obsidianLanguage: 'zh' } });
		const titled = hub.compilePageMarkdown(convert('## 发布说明\n\n正文。\n').markdown);
		const titledNodes = JSON.stringify(titled.nodes);
		expect(titledNodes).not.toContain('"tag":"h1"');
		const opened = (titled.nodes as { type?: string; tag?: string }[]).filter((node) => node.type === 'open' && node.tag === 'h2');
		expect(opened).toHaveLength(1);
		const untitled = hub.compilePageMarkdown(convert('正文。\n\n### 小节\n').markdown);
		expect(JSON.stringify(untitled.nodes)).toContain('"tag":"h1"');
	});
});

import { describe, expect, it } from 'vitest';
import { convertNote } from '../src/convert';
import { headingText, inferLanguage, titleHeadings, pageLanguage, titleHeading } from '../src/convert/page-defaults';
import type { LinkResolver } from '../src/convert/types';
import { pendingInsertion, placeholderId, replacePlaceholder, uploadingText } from '../src/images/placeholder';
import { imageRefs } from '../src/images/references';

const resolver: LinkResolver = { file: () => null, note: () => null };
const convert = (text: string, properties: Record<string, unknown> = {}, obsidianLanguage = 'en') =>
	convertNote({ text, fileBasename: 'My note', properties, resolver, nonce: '0123456789abcdef', pageDefaults: { obsidianLanguage } });

describe('title heading', () => {
	it('adds the title when the note starts with neither a level-one nor a level-two heading', () => {
		expect(titleHeading('Some text\n### Part\n', 'My note')).toBe('# My note\n\n');
		expect(titleHeading('\n\n### Part\n', 'My note')).toBe('# My note\n\n');
		expect(titleHeading('Some text\n## Part\n', 'My note')).toBe('# My note\n\n');
	});

	it('treats a level-two heading like a level-one heading', () => {
		expect(titleHeading('## Another title\ntext', 'My note')).toBe('');
		expect(titleHeading('\n ## Another title ##\n', 'My note')).toBe('');
		expect(titleHeading('Another title\n---\ntext', 'My note')).toBe('');
		expect(titleHeading('intro\n\n## My note\n', 'My note')).toBe('');
		expect(titleHeading('```md\n## My note\n```\nintro', 'My note')).toBe('# My note\n\n');
		expect(titleHeading('---\n\nintro', 'My note')).toBe('# My note\n\n');
	});

	it('never repeats a heading the note already starts with', () => {
		expect(titleHeading('# Another title\ntext', 'My note')).toBe('');
		expect(titleHeading('\n  # Another title #\n', 'My note')).toBe('');
		expect(titleHeading('Another title\n===\ntext', 'My note')).toBe('');
	});

	it('never repeats the title further down, but ignores code', () => {
		expect(titleHeading('![cover](https://e.org/c.png)\n\n# My  Note\n', 'My note')).toBe('');
		expect(titleHeading('```sh\n# My note\n```\ntext', 'My note')).toBe('# My note\n\n');
		expect(titleHeading('intro\n# Chapter 1\n', 'My note')).toBe('# My note\n\n');
	});

	it('keeps the title plain text', () => {
		expect(headingText('a*b_[c]<d> #1 & $x | `y` !')).toBe('a\\*b\\_\\[c\\]\\<d\\> \\#1 \\& \\$x \\| \\`y\\` \\!');
		expect(titleHeadings('# a\n- x\n===\n')).toEqual({ first: true, texts: ['a'] });
		expect(titleHeadings('### c\n## b\nd\n---\n')).toEqual({ first: false, texts: ['b', 'd'] });
	});
});

describe('page language', () => {
	it('respects the lang the note names', () => {
		expect(pageLanguage({ lang: ' ja ' }, '中文内容', 'zh')).toBe('ja');
	});

	it.each([
		['PicGo 2.4.x 版本更新相关，修复了上传问题。', 'en', 'zh-CN'],
		['PicGo 2.4.x 版本更新相关', 'zh-TW', 'zh-TW'],
		['これは日本語のメモです。PicGo を使います。', 'en', 'ja'],
		['이것은 한국어 메모입니다.', 'en', 'ko'],
		['이번 주에 본 애니메이션: 「すずめの戸締まり」와 「君の名は」. 두 작품 모두 감독의 대표작이고 음악도 아주 좋았습니다.', 'en', 'ko'],
		[`最近重看了新海诚的几部作品。${'这部电影的画面和音乐都非常出色，故事讲述了少女在日本各地关闭灾难之门的旅程。'.repeat(3)}片名是《すずめの戸締まり》，另一部是《君の名は》。`, 'en', 'zh-CN'],
		['東京で新しい仕事を始めました。毎日とても忙しいですが、楽しいです。', 'zh', 'ja'],
		['This is an English note with a 中文 word in it.', 'zh', 'en'],
		['Ceci est une note en français.', 'fr', 'fr'],
		['```js\nconst 中文 = 1\n```\nPlain English text here.', 'zh', 'en'],
		['', 'zh', 'zh-CN'],
		['', 'en', 'en'],
		['Hello', undefined, 'en'],
	])('%s (Obsidian %s) → %s', (body, ui, expected) => {
		expect(inferLanguage(body, ui)).toBe(expected);
	});
});

describe('convertNote with page defaults', () => {
	it('adds lang and the title heading, and keeps both when the note has them', () => {
		expect(convert('第一段内容。\n').markdown).toBe('---\nlang: "zh-CN"\npicgo-client: obsidian\n---\n# My note\n\n第一段内容。\n');
		expect(convert('---\ntitle: 标题\nlang: en\n---\n# 标题\n正文\n', { title: '标题', lang: 'en' }).markdown).toBe(
			'---\nlang: "en"\npicgo-client: obsidian\n---\n# 标题\n正文\n',
		);
	});

	it('uses the frontmatter title for the heading', () => {
		const result = convert('Body text.\n', { title: 'Release *notes*' });
		expect(result.title).toBe('Release *notes*');
		expect(result.markdown).toBe('---\nlang: "en"\npicgo-client: obsidian\n---\n# Release \\*notes\\*\n\nBody text.\n');
	});

	it('changes nothing without page defaults', () => {
		const result = convertNote({ text: '中文\n', fileBasename: 'n', properties: {}, resolver, nonce: '0123456789abcdef' });
		expect(result.markdown).toBe('---\npicgo-client: obsidian\n---\n中文\n');
	});
});

describe('upload placeholders', () => {
	it('are unique image references that can be found again after edits', () => {
		const id = placeholderId(new Uint8Array([0, 35, 36, 71, 255, 1, 2, 3]));
		expect(id).toBe('0z0z3123');
		const a = uploadingText('Uploading', 'aaaa');
		const b = uploadingText('Up[lo]ading', 'bbbb');
		expect(b).toBe('![Uploading… bbbb]()');
		expect(uploadingText('PicGo Uploading', 'cccccccc')).toBe('![PicGo Uploading… cccccccc]()');
		expect(uploadingText('PicGo 上传中', 'cccccccc')).toBe('![PicGo 上传中… cccccccc]()');
		const inserted = pendingInsertion('caption', [a, b]);
		expect(inserted).toBe(`caption\n${a}\n${b}`);
		expect(imageRefs(inserted).map((r) => r.target)).toEqual(['', '']);
		const edited = `typed before\n${inserted}\nafter`;
		const once = replacePlaceholder(edited, b, '![b](https://e.org/b.png)')!;
		expect(replacePlaceholder(once, a, '![a](https://e.org/a.png)')).toBe(
			'typed before\ncaption\n![a](https://e.org/a.png)\n![b](https://e.org/b.png)\nafter',
		);
		expect(replacePlaceholder('gone', a, 'x')).toBeNull();
		expect(pendingInsertion('', [a])).toBe(a);
	});
});

import { afterEach, describe, expect, it } from 'vitest';
import { HubError } from '../src/api/errors';
import { parsePendingLogin } from '../src/auth/pending';
import { setLocale } from '../src/i18n';
import { readBinding } from '../src/publish/binding';
import { describeDegradations } from '../src/publish/degradations';
import { PublishError } from '../src/publish/flow';
import { sha256Hex } from '../src/publish/hash';
import { resolveRelativePath } from '../src/publish/paths';
import { DEFAULT_DATA, normalizePluginData } from '../src/publish/state';
import { describeUnknownError, isKnownError, toUserError } from '../src/publish/user-error';

afterEach(() => setLocale('en'));

describe('normalizePluginData', () => {
	it('never shares nested objects with DEFAULT_DATA', () => {
		const data = normalizePluginData(null);
		expect(data).toEqual(DEFAULT_DATA);
		expect(data.assetCache).not.toBe(DEFAULT_DATA.assetCache);
		expect(data.pages).not.toBe(DEFAULT_DATA.pages);
		data.pages.x = { draftVersion: 1, publicationVersion: 1 };
		expect(DEFAULT_DATA.pages).toEqual({});
	});

	it('copies stored values and drops unknown keys and malformed entries', () => {
		const raw = {
			hubOrigin: 'https://old.example',
			environment: 'staging',
			assetCache: { a: 'https://m.example/a.png', b: 5 },
			pages: { p1: { draftVersion: 2, publicationVersion: 1, extra: true }, p2: { draftVersion: 'x' }, p3: null },
		};
		const data = normalizePluginData(raw);
		expect(data).toEqual({
			environment: 'staging',
			assetCache: { a: 'https://m.example/a.png' },
			pages: { p1: { draftVersion: 2, publicationVersion: 1 } },
		});
		expect(data.assetCache).not.toBe(raw.assetCache);
		expect('hubOrigin' in data).toBe(false);
	});

	it('falls back to production and empty maps for garbage', () => {
		expect(normalizePluginData({ environment: 7, assetCache: [], pages: 'x' })).toEqual(DEFAULT_DATA);
		expect(normalizePluginData('text')).toEqual(DEFAULT_DATA);
	});
});

describe('resolveRelativePath', () => {
	it('resolves against the folder of the note', () => {
		expect(resolveRelativePath('a/b/note.md', './img.png')).toBe('a/b/img.png');
		expect(resolveRelativePath('a/b/note.md', '../x.png')).toBe('a/x.png');
		expect(resolveRelativePath('a/b/note.md', '../../x.png')).toBe('x.png');
		expect(resolveRelativePath('note.md', './x.png')).toBe('x.png');
	});

	it('returns null for non-relative links and links that leave the vault', () => {
		expect(resolveRelativePath('a/note.md', 'x.png')).toBeNull();
		expect(resolveRelativePath('a/note.md', '../../x.png')).toBeNull();
		expect(resolveRelativePath('note.md', '../x.png')).toBeNull();
		expect(resolveRelativePath('a/note.md', './')).toBe('a');
	});
});

describe('readBinding', () => {
	it('reads string values only', () => {
		expect(readBinding({ 'picgo-page': 'p', 'picgo-url': 'https://x' })).toEqual({ pageId: 'p', url: 'https://x' });
		expect(readBinding({ 'picgo-page': 5, 'picgo-url': '' })).toEqual({ pageId: null, url: null });
		expect(readBinding(undefined)).toEqual({ pageId: null, url: null });
	});
});

describe('parsePendingLogin', () => {
	it('accepts a well-formed record and rejects anything else', () => {
		const ok = { state: 's', verifier: 'v', mode: 'app', expiresAt: 5 };
		expect(parsePendingLogin(ok)).toEqual(ok);
		expect(parsePendingLogin({ ...ok, mode: 'other' })).toBeNull();
		expect(parsePendingLogin({ ...ok, expiresAt: 'x' })).toBeNull();
		expect(parsePendingLogin({ state: 's' })).toBeNull();
		expect(parsePendingLogin(null)).toBeNull();
		expect(parsePendingLogin('s')).toBeNull();
	});
});

describe('sha256Hex', () => {
	it('returns lower-case hex', async () => {
		const bytes = new TextEncoder().encode('abc');
		expect(await sha256Hex(bytes.buffer)).toBe(
			'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
		);
	});
});

describe('describeDegradations', () => {
	it('lists only kinds that occurred, in English or Chinese', () => {
		expect(describeDegradations({ math: 2, highlight: 0 })).toEqual(['Math formulas appear as code: 2']);
		setLocale('zh');
		expect(describeDegradations({ unpublishedLink: 1 }, ['PicGo'])).toEqual(['当前笔记里链接的其他笔记不会一并发布到 PicGo Pages，将显示为纯文本：[[PicGo]]']);
		expect(describeDegradations({})).toEqual([]);
	});

	it('never mentions removed comments, so a note with only comments shows no section', () => {
		expect(describeDegradations({ commentRemoved: 3 })).toEqual([]);
		expect(describeDegradations({ commentRemoved: 1, math: 1 })).toEqual(['Math formulas appear as code: 1']);
	});

	it('names the linked notes, at most five, then how many more', () => {
		expect(describeDegradations({ unpublishedLink: 2 }, ['PicGo', 'Notes/Plan'])).toEqual([
			'Other notes linked from this note are not published to PicGo Pages with it and will appear as plain text: [[PicGo]], [[Notes/Plan]]',
		]);
		const names = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
		expect(describeDegradations({ unpublishedLink: 7 }, names)).toEqual([
			'Other notes linked from this note are not published to PicGo Pages with it and will appear as plain text: [[A]], [[B]], [[C]], [[D]], [[E]] and 2 more',
		]);
		setLocale('zh');
		expect(describeDegradations({ unpublishedLink: 7 }, names)).toEqual([
			'当前笔记里链接的其他笔记不会一并发布到 PicGo Pages，将显示为纯文本：[[A]]、[[B]]、[[C]]、[[D]]、[[E]]…（共 7 篇）',
		]);
	});
});

describe('toUserError', () => {
	const portal = 'https://cloud.picgo.app';

	it('translates publish errors', () => {
		expect(toUserError(new PublishError('error.fileTooLargeLocal', { name: 'a.png' }), portal)).toEqual({
			message: '"a.png" is too large to upload (limit 100 MiB).',
			links: [],
		});
	});

	it('uses 100 MiB in the Chinese local size error too', () => {
		setLocale('zh');
		expect(toUserError(new PublishError('error.fileTooLargeLocal', { name: 'a.png' }), portal).message).toContain('100 MiB');
	});

	it('maps hub error help links onto the portal', () => {
		const error = new HubError('http', 409, 'PAGE_COUNT_LIMIT', 'limit', { total: 5, limit: 5 });
		const result = toUserError(error, portal);
		expect(result.message).toBe('PicGo Pages limit reached (5/5).');
		expect(result.links.map((link) => link.url)).toEqual([`${portal}/pricing`, `${portal}/pages`]);
	});

	it('hides the text of unknown errors', () => {
		const result = toUserError(new Error('token abc123 leaked'), portal);
		expect(result.message).toBe('Something went wrong. Try again.');
		expect(result.message).not.toContain('abc123');
		expect(result.links).toEqual([]);
	});

	it('logs only the class name of an unexpected error, never its text', () => {
		expect(describeUnknownError(new TypeError('token abc123 leaked'))).toBe('TypeError');
		expect(describeUnknownError('token abc123')).toBe('string');
		expect(describeUnknownError(undefined)).toBe('undefined');
		expect(isKnownError(new Error('x'))).toBe(false);
		expect(isKnownError(new PublishError('error.fileTooLargeLocal', { name: 'a' }))).toBe(true);
		expect(isKnownError(new HubError('http', 500, null, 'x'))).toBe(true);
	});
});

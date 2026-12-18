import { afterEach, describe, expect, it } from 'vitest';
import { docsUrl, linkParts } from '../src/docs-links';
import { currentLocale, setLocale, t } from '../src/i18n';
import { en } from '../src/i18n/en';
import { zh } from '../src/i18n/zh';

afterEach(() => setLocale('en'));

describe('documentation links', () => {
	it('links to the Chinese docs for Chinese and to the English docs otherwise', () => {
		expect(docsUrl('serverUpload', 'zh')).toBe('https://docs.picgo.app/zh/gui/guide/advance#server-upload-options');
		expect(docsUrl('serverUpload', 'en')).toBe('https://docs.picgo.app/gui/guide/advance#server-upload-options');
		expect(docsUrl('pages', 'zh')).toBe('https://docs.picgo.app/zh/cloud/pages');
		expect(docsUrl('pages', 'en')).toBe('https://docs.picgo.app/cloud/pages');
	});

	it.each([
		['zh', 'zh'],
		['zh-TW', 'zh'],
		['en', 'en'],
		['ja', 'en'],
	] as const)('Obsidian language %s uses the %s docs', (language, expected) => {
		setLocale(language);
		expect(currentLocale()).toBe(expected);
	});

	it('turns PicGo Pages into the link, or adds a Docs link', () => {
		setLocale('zh');
		expect(linkParts(t('settings.cloudForPagesApp'), 'PicGo Pages', t('link.docs'))).toEqual({
			before: '发布到 ',
			link: 'PicGo Pages',
			after: ' 时优先通过已登录 PicGo Cloud 的 PicGo 桌面端，否则使用这里的账号。',
		});
		expect(linkParts(t('route.routeDesc'), null, t('link.docs'))).toEqual({ before: `${zh['route.routeDesc']} `, link: '参考文档', after: '' });
		setLocale('en');
		expect(linkParts('No product here.', 'PicGo Pages', t('link.docs'))).toEqual({ before: 'No product here. ', link: 'Docs', after: '' });
	});
});

describe('PicGo Pages wording', () => {
	it('never calls the publishing feature a plain "page" in Chinese', () => {
		const page = Object.entries(zh).filter(([key, value]) => value.includes('页面') && key !== 'route.status');
		expect(page).toEqual([]);
	});

	it.each(['settings.cloudForAll', 'settings.cloudForPagesApp', 'settings.cloudForPages', 'settings.cloudForPagesRemote', 'settings.clearUploadCacheDesc'] as const)(
		'%s mentions PicGo Pages in both languages, so it can carry the docs link',
		(key) => {
			expect(en[key]).toContain('PicGo Pages');
			expect(zh[key]).toContain('PicGo Pages');
		},
	);
});

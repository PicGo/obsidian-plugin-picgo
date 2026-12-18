import { afterEach, describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en';
import { zh } from '../src/i18n/zh';
import { setLocale, t } from '../src/i18n';

afterEach(() => setLocale('en'));

describe('i18n', () => {
	it('keeps zh and en keys identical', () => {
		expect(Object.keys(zh).sort()).toEqual(Object.keys(en).sort());
	});

	it('uses Chinese for zh* languages', () => {
		setLocale('zh-TW');
		expect(t('settings.account')).toBe(zh['settings.account']);
		setLocale('zh');
		expect(t('settings.account')).toBe(zh['settings.account']);
	});

	it('uses English for other languages', () => {
		setLocale('fr');
		expect(t('settings.account')).toBe(en['settings.account']);
	});

	it('fills {{name}} placeholders', () => {
		setLocale('en');
		expect(t('confirm.uploadAndPublish', { n: 3 })).toBe('Upload 3 files and publish');
	});

	it('leaves unknown placeholders untouched', () => {
		setLocale('en');
		expect(t('confirm.uploadAndPublish')).toBe('Upload {{n}} files and publish');
	});

	it('names PicGo Pages in the route status and marks a successful check', () => {
		setLocale('zh');
		const routes = t('route.status', { upload: zh['route.local'], pages: zh['route.local'] });
		expect(routes).toBe('上传：PicGo 桌面端 · 发布 PicGo Pages：PicGo 桌面端');
		expect(t('route.connected', { routes })).toBe('✅ 已连接 PicGo 桌面端。上传：PicGo 桌面端 · 发布 PicGo Pages：PicGo 桌面端');
		expect(t('core.found', { version: '3.3.4' })).toBe('✅ PicGo-Core 3.3.4');
		expect(t('route.checkFailed', { reason: t('route.offline') })).toBe(`❌ ${zh['route.offline']}`);
		expect(t('core.notFound', { reason: 'x' })).toBe('❌ PicGo-Core 无法使用。x');
		setLocale('en');
		expect(t('route.checkFailed', { reason: t('route.secret') })).toBe(`❌ ${en['route.secret']}`);
		expect(t('core.notFound', { reason: 'x' })).toBe('❌ PicGo-Core is not working. x');
		expect(t('route.status', { upload: en['route.local'], pages: en['route.cloud'] })).toBe('Uploads: PicGo app · Publish PicGo Pages: PicGo Cloud');
		expect(t('route.connected', { routes: 'x' })).toBe('✅ Connected to the PicGo app. x');
		expect(t('core.found', { version: '3.3.4' })).toBe('✅ PicGo-Core 3.3.4');
	});

	it('marks the sign-in state of the account', () => {
		setLocale('zh');
		expect(t('settings.signedIn')).toBe('✅ 已在此设备登录。');
		expect(t('settings.signedOut')).toBe('❌ 尚未登录。');
		expect(t('settings.signedOutResumable').startsWith('❌ ')).toBe(true);
		setLocale('en');
		expect(t('settings.signedIn')).toBe('✅ Signed in on this device.');
		expect(t('settings.signedOut')).toBe('❌ Not signed in.');
		expect(t('settings.signedOutResumable').startsWith('❌ ')).toBe(true);
	});

	it('tells a PicGo-Core check failure from an upload failure', () => {
		setLocale('zh');
		expect(t('core.checkFailed', { reason: 'exec: node: not found' })).toBe('PicGo-Core 检测失败：exec: node: not found');
		expect(t('route.coreFailed', { reason: 'x' })).toBe('PicGo-Core 上传失败：x');
		setLocale('en');
		expect(t('core.checkFailed', { reason: 'x' })).toBe('PicGo-Core check failed: x');
		expect(t('route.coreFailed', { reason: 'x' })).toBe('PicGo-Core upload failed: x');
	});

	it('names the publish cache after PicGo Pages', () => {
		setLocale('zh');
		expect(t('settings.clearUploadCache')).toBe('PicGo Pages 发布缓存');
		setLocale('en');
		expect(t('settings.clearUploadCache')).toBe('PicGo Pages publish cache');
	});

	it('titles and explains the image automation switches', () => {
		setLocale('zh');
		expect(t('auto.network')).toBe('是否自动转存网络图片');
		expect(t('auto.trash')).toBe('上传后清理本地原图');
		expect(t('auto.trashDesc')).toBe('手动上传库内本地图片成功后，弹窗询问是否删除不再被引用的原图，按 Obsidian「已删除的文件」设置处理。');
		expect(t('auto.mixedDesc')).toContain('剪贴板同时包含图片和文字');
		setLocale('en');
		expect(t('auto.mixed')).toBe('Upload images in mixed pastes');
		expect(t('auto.network')).toBe('Automatically re-upload remote images');
		expect(t('auto.trash')).toBe('Clean up local images after upload');
		expect(t('auto.trashDesc')).toBe('After manually uploading local vault images, ask whether to delete unreferenced original files, following the Deleted files setting in Obsidian.');
	});

	it('brands the uploading placeholder with PicGo', () => {
		setLocale('zh');
		expect(t('images.uploading')).toBe('PicGo 上传中');
		setLocale('en');
		expect(t('images.uploading')).toBe('PicGo Uploading');
	});
});

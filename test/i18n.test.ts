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
		expect(t('settings.environment')).toBe(zh['settings.environment']);
		setLocale('zh');
		expect(t('settings.environment')).toBe(zh['settings.environment']);
	});

	it('uses English for other languages', () => {
		setLocale('fr');
		expect(t('settings.environment')).toBe(en['settings.environment']);
	});

	it('fills {{name}} placeholders', () => {
		setLocale('en');
		expect(t('confirm.publishFiles', { n: 3 })).toBe('Make 3 files public and publish');
	});

	it('leaves unknown placeholders untouched', () => {
		setLocale('en');
		expect(t('confirm.publishFiles')).toBe('Make {{n}} files public and publish');
	});
});

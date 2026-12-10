import { describe, expect, it } from 'vitest';
import { defaultDeviceName, normalizeDeviceName } from '../src/device';

const none = {
	isIosApp: false,
	isAndroidApp: false,
	isMacOS: false,
	isWin: false,
	isLinux: false,
	isTablet: false,
};

describe('defaultDeviceName', () => {
	it('names iOS devices', () => {
		expect(defaultDeviceName({ ...none, isIosApp: true, isTablet: true })).toBe('iPad');
		expect(defaultDeviceName({ ...none, isIosApp: true })).toBe('iPhone');
	});

	it('names Android devices', () => {
		expect(defaultDeviceName({ ...none, isAndroidApp: true, isTablet: true })).toBe(
			'Android tablet',
		);
		expect(defaultDeviceName({ ...none, isAndroidApp: true })).toBe('Android');
	});

	it('names desktop platforms', () => {
		expect(defaultDeviceName({ ...none, isMacOS: true })).toBe('Mac');
		expect(defaultDeviceName({ ...none, isWin: true })).toBe('Windows');
		expect(defaultDeviceName({ ...none, isLinux: true })).toBe('Linux');
	});

	it('falls back to Device', () => {
		expect(defaultDeviceName(none)).toBe('Device');
	});
});

describe('normalizeDeviceName', () => {
	it('strips control and format characters and trims', () => {
		expect(normalizeDeviceName('  My\u0007 Phone\u200b ', 'Device')).toBe('My Phone');
	});

	it('truncates to 64 characters', () => {
		expect(normalizeDeviceName('x'.repeat(80), 'D')).toHaveLength(64);
	});

	it('truncates by code point', () => {
		const result = normalizeDeviceName('😀'.repeat(70), 'D');
		expect(Array.from(result)).toHaveLength(64);
		expect(result).toBe('😀'.repeat(64));
	});

	it('uses the fallback when empty', () => {
		expect(normalizeDeviceName(' \t', 'Mac')).toBe('Mac');
		expect(normalizeDeviceName('\u200b\u0007', 'Mac')).toBe('Mac');
	});
});

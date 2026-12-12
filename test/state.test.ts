import { describe, expect, it } from 'vitest';
import { clearUploadCache, normalizePluginData } from '../src/publish/state';

describe('normalizePluginData asset cache', () => {
	it('drops cached values that are not https URLs', () => {
		const data = normalizePluginData({ assetCache: { a: 'uuid-like', b: 'https://m.example/b.png', c: 'http://m.example/c.png' } });
		expect(data.assetCache).toEqual({ b: 'https://m.example/b.png' });
	});
});

describe('clearUploadCache', () => {
	it('empties the upload cache without changing the environment or page versions', () => {
		const data = normalizePluginData({
			environment: 'staging',
			assetCache: { 'attachments/a.png\nabc': 'https://m.example/a.png' },
			pages: { p1: { draftVersion: 2, publicationVersion: 1 } },
		});
		clearUploadCache(data);
		expect(data).toEqual({
			environment: 'staging', assetCache: {}, pages: { p1: { draftVersion: 2, publicationVersion: 1 } },
		});
	});
});

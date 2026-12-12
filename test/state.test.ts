import { describe, expect, it } from 'vitest';
import { normalizePluginData } from '../src/publish/state';

describe('normalizePluginData asset cache', () => {
	it('drops cached values that are not https URLs', () => {
		const data = normalizePluginData({ assetCache: { a: 'uuid-like', b: 'https://m.example/b.png', c: 'http://m.example/c.png' } });
		expect(data.assetCache).toEqual({ b: 'https://m.example/b.png' });
	});
});

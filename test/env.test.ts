import { describe, expect, it } from 'vitest';
import { getEnvironment } from '../src/env';

describe('getEnvironment', () => {
	it('returns production origins', () => {
		expect(getEnvironment('production')).toEqual({
			id: 'production',
			portalOrigin: 'https://cloud.picgo.app',
			apiOrigin: 'https://api.picgo.app',
		});
	});

	it('returns staging origins', () => {
		expect(getEnvironment('staging')).toEqual({
			id: 'staging',
			portalOrigin: 'https://dev-cloud.picgo.app',
			apiOrigin: 'https://dev-api.picgo.app',
		});
	});

	it.each(['nope', '', undefined, null, 42])('falls back to production for %s', (value) => {
		expect(getEnvironment(value).id).toBe('production');
	});
});

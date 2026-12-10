import { describe, expect, it } from 'vitest';
import { normalizeHubOrigin } from '../src/hub-origin';

describe('normalizeHubOrigin', () => {
	it('keeps an https origin', () => {
		expect(normalizeHubOrigin('https://cloud.picgo.app')).toBe('https://cloud.picgo.app');
	});

	it('drops path, query and fragment', () => {
		expect(normalizeHubOrigin(' https://dev-cloud.picgo.app/profile?x=1#y ')).toBe(
			'https://dev-cloud.picgo.app',
		);
	});

	it.each(['', 'cloud.picgo.app', 'http://cloud.picgo.app', 'https://u:p@cloud.picgo.app'])(
		'rejects %s',
		(value) => {
			expect(normalizeHubOrigin(value)).toBeNull();
		},
	);
});

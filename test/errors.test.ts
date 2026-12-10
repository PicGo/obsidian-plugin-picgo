import { describe, expect, it } from 'vitest';
import { describeError, HubError } from '../src/api/errors';
import { en } from '../src/i18n/en';
import { zh } from '../src/i18n/zh';

const http = (status: number, code: string | null, message = 'm', details?: unknown) =>
	new HubError('http', status, code, message, details);

describe('describeError', () => {
	it('maps the page limit with counts and both links', () => {
		expect(describeError(http(409, 'PAGE_COUNT_LIMIT', 'm', { total: 3, limit: 3 }))).toEqual({
			key: 'error.pageLimit',
			vars: { total: 3, limit: 3 },
			links: ['pricing', 'portalPages'],
		});
	});

	it('falls back to question marks when page limit details are missing', () => {
		expect(describeError(http(409, 'PAGE_COUNT_LIMIT'))).toEqual({
			key: 'error.pageLimit',
			vars: { total: '?', limit: '?' },
			links: ['pricing', 'portalPages'],
		});
	});

	it('maps an account without pages access', () => {
		expect(describeError(http(403, 'FORBIDDEN', 'Pages are not available for this account')).key).toBe('error.pagesUnavailable');
	});

	it('maps other FORBIDDEN errors to the generic message', () => {
		const described = describeError(http(403, 'FORBIDDEN', 'Nope'));
		expect(described).toEqual({ key: 'error.generic', vars: { message: 'Nope' }, links: [] });
	});

	it('maps network errors, 401 and the service-unavailable code', () => {
		expect(describeError(new HubError('network', 0, null, 'x')).key).toBe('error.network');
		expect(describeError(http(401, null, 'Unauthorized')).key).toBe('error.unauthorized');
		expect(describeError(http(503, 'PAGE_PUBLISHING_UNAVAILABLE')).key).toBe('error.publishingUnavailable');
	});

	it.each([
		['QUOTA_EXCEEDED', 'error.quotaExceeded', ['pricing']],
		['IMAGE_TOO_LARGE', 'error.fileTooLarge', ['pricing']],
		['VIDEO_TOO_LARGE', 'error.fileTooLarge', ['pricing']],
		['AUDIO_TOO_LARGE', 'error.fileTooLarge', ['pricing']],
		['FILE_TOO_LARGE', 'error.fileTooLarge', ['pricing']],
		['FORBIDDEN_EXTENSION', 'error.unsupportedFileType', []],
		['UNSUPPORTED_MEDIA_TYPE', 'error.unsupportedFileType', []],
		['CONTENT_TYPE_EXTENSION_MISMATCH', 'error.unsupportedFileType', []],
		['ACCOUNT_FROZEN', 'error.accountFrozen', ['pricing']],
		['PAGE_MARKDOWN_SIZE', 'error.noteTooLarge', []],
		['PAGE_MARKDOWN_STRUCTURE', 'error.noteTooComplex', []],
	])('maps %s', (code, key, links) => {
		expect(describeError(http(400, code))).toEqual({ key, links });
	});

	it('maps unknown codes to the generic message with the server message', () => {
		expect(describeError(http(500, 'WHATEVER', 'boom'))).toEqual({
			key: 'error.generic',
			vars: { message: 'boom' },
			links: [],
		});
	});

	it('describes non-Hub errors generically', () => {
		expect(describeError(new Error('oops'))).toEqual({ key: 'error.generic', vars: { message: 'oops' }, links: [] });
		expect(describeError('plain')).toEqual({ key: 'error.generic', vars: { message: 'plain' }, links: [] });
	});

	it('has English and Chinese text for every error key', () => {
		const errorKeys = Object.keys(en).filter((key) => key.startsWith('error.'));
		expect(errorKeys.length).toBeGreaterThan(0);
		for (const key of errorKeys) {
			expect(zh).toHaveProperty([key]);
		}
	});
});

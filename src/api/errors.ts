import type { MessageKey } from '../i18n';

export class HubError extends Error {
	constructor(
		readonly kind: 'http' | 'network',
		readonly status: number,
		readonly code: string | null,
		message: string,
		readonly details?: unknown,
	) {
		super(message);
		this.name = 'HubError';
	}
}

export type HelpLink = 'pricing' | 'portalPages';

export interface ErrorDescription {
	key: MessageKey;
	vars?: Record<string, string | number>;
	links: HelpLink[];
}

const PAGES_UNAVAILABLE_MESSAGE = 'Pages are not available for this account';

function count(details: unknown, field: 'total' | 'limit'): string | number {
	if (typeof details === 'object' && details !== null) {
		const value = (details as Record<string, unknown>)[field];
		if (typeof value === 'number' || typeof value === 'string') return value;
	}
	return '?';
}

function describeHubError(error: HubError): ErrorDescription {
	if (error.kind === 'network') return { key: 'error.network', links: [] };
	if (error.status === 401) return { key: 'error.unauthorized', links: [] };
	switch (error.code) {
		case 'FORBIDDEN':
			if (error.status === 403 && error.message === PAGES_UNAVAILABLE_MESSAGE) {
				return { key: 'error.pagesUnavailable', links: [] };
			}
			break;
		case 'PAGE_PUBLISHING_UNAVAILABLE':
			return { key: 'error.publishingUnavailable', links: [] };
		case 'PAGE_COUNT_LIMIT':
			return {
				key: 'error.pageLimit',
				vars: { total: count(error.details, 'total'), limit: count(error.details, 'limit') },
				links: ['pricing', 'portalPages'],
			};
		case 'QUOTA_EXCEEDED':
			return { key: 'error.quotaExceeded', links: ['pricing'] };
		case 'IMAGE_TOO_LARGE':
		case 'VIDEO_TOO_LARGE':
		case 'AUDIO_TOO_LARGE':
		case 'FILE_TOO_LARGE':
			return { key: 'error.fileTooLarge', links: ['pricing'] };
		case 'FORBIDDEN_EXTENSION':
		case 'UNSUPPORTED_MEDIA_TYPE':
		case 'CONTENT_TYPE_EXTENSION_MISMATCH':
			return { key: 'error.unsupportedFileType', links: [] };
		case 'ACCOUNT_FROZEN':
			return { key: 'error.accountFrozen', links: ['pricing'] };
		case 'PAGE_MARKDOWN_SIZE':
			return { key: 'error.noteTooLarge', links: [] };
		case 'PAGE_MARKDOWN_STRUCTURE':
			return { key: 'error.noteTooComplex', links: [] };
	}
	// The server's own text (an HTML error page, an unexpected JSON body) is never shown.
	if (error.status <= 0) return { key: 'error.unexpected', links: [] };
	return { key: 'error.generic', vars: { status: error.status }, links: [] };
}

/** Maps any thrown value to a localizable message key, its variables and the help links to offer. */
export function describeError(error: unknown): ErrorDescription {
	if (error instanceof HubError) return describeHubError(error);
	return { key: 'error.unexpected', links: [] };
}

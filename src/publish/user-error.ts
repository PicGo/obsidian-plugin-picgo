import { describeError, HubError } from '../api/errors';
import { t } from '../i18n';
import { PublishError } from './flow';

export interface UserLink {
	label: string;
	url: string;
}

export interface UserError {
	message: string;
	links: UserLink[];
}

/**
 * What to show the user for a thrown value. Only known error types contribute their own text;
 * anything else gets a generic message so no stack, token or note content can reach a notice.
 */
export function toUserError(error: unknown, portalOrigin: string): UserError {
	if (error instanceof PublishError) return { message: t(error.key, error.vars), links: [] };
	if (!(error instanceof HubError)) return { message: t('error.unexpected'), links: [] };
	const description = describeError(error);
	return {
		message: t(description.key, description.vars),
		links: description.links.map((link) =>
			link === 'pricing'
				? { label: t('link.pricing'), url: `${portalOrigin}/pricing` }
				: { label: t('link.portalPages'), url: `${portalOrigin}/pages` },
		),
	};
}

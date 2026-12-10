import { FM_PAGE, FM_URL } from '../constants';

export interface PageBinding {
	pageId: string | null;
	url: string | null;
}

function nonEmptyString(value: unknown): string | null {
	return typeof value === 'string' && value !== '' ? value : null;
}

/** Reads the `picgo-page` and `picgo-url` properties; anything that is not a non-empty string counts as absent. */
export function readBinding(frontmatter: Record<string, unknown> | null | undefined): PageBinding {
	return { pageId: nonEmptyString(frontmatter?.[FM_PAGE]), url: nonEmptyString(frontmatter?.[FM_URL]) };
}

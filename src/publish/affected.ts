import { t } from '../i18n';
import type { PagePreflight } from '../api/pages';

/**
 * Lines that tell the user how many pages a file that is about to become public already appears in.
 * The server lists only a few titles as examples, so the count is always shown and the rest are named as "more".
 */
export function describeAffectedPages(file: PagePreflight['privateAssets'][number]): string[] {
	const titles = [...new Set(file.affectedPages.map((page) => page.title).filter((title) => title !== ''))];
	if (file.affectedPageCount <= 0 && titles.length === 0) return [];
	const lines = [t('confirm.affectedCount', { count: file.affectedPageCount })];
	if (titles.length > 0) lines.push(t('confirm.examples', { titles: titles.join(', ') }));
	const more = file.affectedPageCount - file.affectedPages.length;
	if (titles.length > 0 && more > 0) lines.push(t('confirm.andMore', { count: more }));
	return lines;
}

export type DocsPage = 'serverUpload' | 'pages';

const PATHS: Record<DocsPage, string> = {
	serverUpload: '/gui/guide/advance#server-upload-options',
	pages: '/cloud/pages',
};

/** The PicGo documentation page in the plugin's language: Chinese under `/zh`, everything else in English. */
export function docsUrl(page: DocsPage, locale: 'zh' | 'en'): string {
	return `https://docs.picgo.app${locale === 'zh' ? '/zh' : ''}${PATHS[page]}`;
}

/**
 * How to show `text` with a link: the first occurrence of `phrase` becomes the link, or, without one, a separate
 * `label` link is added after the text.
 */
export function linkParts(text: string, phrase: string | null, label: string): { before: string; link: string; after: string } {
	const at = phrase ? text.indexOf(phrase) : -1;
	if (phrase && at >= 0) return { before: text.slice(0, at), link: phrase, after: text.slice(at + phrase.length) };
	return { before: `${text} `, link: label, after: '' };
}

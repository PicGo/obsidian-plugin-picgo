import { Notice, Platform } from 'obsidian';
import { openInBrowser } from '../external-link';
import { docsUrl, linkParts, type DocsPage } from '../docs-links';
import { currentLocale } from '../i18n';
import { t, type MessageKey } from '../i18n';
import { describeUnknownError, isKnownError, toUserError, type UserLink } from '../publish/user-error';

const DEFAULT_DURATION_MS = 8000;

/** Opens a web page in the system's default browser, never in Obsidian's Web viewer; see `openInBrowser`. */
export function openExternal(url: string): void {
	void openInBrowser(url, {
		desktop: Platform.isDesktop,
		loadShell: async () => {
			if (!Platform.isDesktop) return null;
			const { shell } = await import('electron');
			return shell;
		},
		windowOpen: (target) => window.open(target, '_blank'),
	});
}

/**
 * A setting description with a link to the PicGo documentation in the plugin's language, opened in the system
 * browser. `phrase` (e.g. `PicGo Pages`) becomes the link when the text contains it; otherwise a Docs link follows.
 */
export function docsDescription(text: string, page: DocsPage, phrase: string | null = null): DocumentFragment {
	const url = docsUrl(page, currentLocale());
	const { before, link, after } = linkParts(text, phrase, t('link.docs'));
	return createFragment((fragment) => {
		fragment.appendText(before);
		const anchor = fragment.createEl('a', { text: link, href: url });
		anchor.addEventListener('click', (event) => {
			event.preventDefault();
			openExternal(url);
		});
		fragment.appendText(after);
	});
}

/** A notice with a message and clickable links (the links open in the browser). */
export function showNotice(message: string, links: UserLink[] = [], duration = DEFAULT_DURATION_MS): Notice {
	if (links.length === 0) return new Notice(message, duration);
	return new Notice(
		createFragment((fragment) => {
			fragment.createSpan({ text: message });
			for (const link of links) {
				fragment.createEl('br');
				const anchor = fragment.createEl('a', { text: link.label, href: link.url });
				// Through the system browser too, not whatever Obsidian does with a clicked link.
				anchor.addEventListener('click', (event) => {
					event.preventDefault();
					openExternal(link.url);
				});
			}
		}),
		duration,
	);
}

/** A notice with buttons that run an action, e.g. starting a sign-in. */
export function showActionNotice(message: string, actions: { label: string; run: () => void }[], duration = DEFAULT_DURATION_MS): Notice {
	return new Notice(
		createFragment((fragment) => {
			fragment.createSpan({ text: message });
			for (const action of actions) {
				fragment.createEl('br');
				const link = fragment.createEl('a', { text: action.label, href: '#' });
				link.addEventListener('click', (event) => {
					event.preventDefault();
					action.run();
				});
			}
		}),
		duration,
	);
}

/**
 * Shows a failure in words the user can act on; never the raw error, a stack or a token.
 * An unexpected error is logged as `context` (a fixed label) plus its class name, nothing else.
 */
export function showError(error: unknown, portalOrigin: string, context: string): void {
	if (!isKnownError(error)) console.error(`PicGo: ${context}`, describeUnknownError(error));
	const { message, links } = toUserError(error, portalOrigin);
	showNotice(message, links);
}

/** One notice that is updated while a long operation runs, instead of a new one per step. */
export class ProgressNotice {
	private notice: Notice | null = null;

	update(key: MessageKey, vars?: Record<string, string | number>): void {
		const message = t(key, vars);
		if (this.notice) {
			this.notice.setMessage(message);
		} else {
			this.notice = new Notice(message, 0);
		}
	}

	hide(): void {
		this.notice?.hide();
		this.notice = null;
	}
}

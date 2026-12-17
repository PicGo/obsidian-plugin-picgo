export interface ExternalShell {
	openExternal(url: string): Promise<void>;
}

export interface LinkOpener {
	desktop: boolean;
	/** Electron's shell on desktop; null when it cannot be loaded. */
	loadShell(): Promise<ExternalShell | null>;
	/** The fallback, e.g. `window.open(url, '_blank')`. */
	windowOpen(url: string): void;
}

/** Only web addresses may leave Obsidian. */
export function webUrl(url: string): string | null {
	try {
		const parsed = new URL(url);
		return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
	} catch {
		return null;
	}
}

/**
 * Opens a web page in the system's default browser. On desktop that is Electron's `shell.openExternal`, because
 * `window.open` and plain links can be taken over by Obsidian's Web viewer, which must not host the sign-in (the
 * browser has the user's PicGo Cloud session and returns to Obsidian through `obsidian://`). Mobile, or a desktop
 * where the shell is unavailable or fails, falls back to `window.open`, which the system hands to the browser.
 */
export async function openInBrowser(url: string, opener: LinkOpener): Promise<'shell' | 'window' | 'refused'> {
	const target = webUrl(url);
	if (!target) return 'refused';
	if (opener.desktop) {
		try {
			const shell = await opener.loadShell();
			if (shell) {
				await shell.openExternal(target);
				return 'shell';
			}
		} catch {
			// Fall back below.
		}
	}
	opener.windowOpen(target);
	return 'window';
}

import { describe, expect, it } from 'vitest';
import { openInBrowser, webUrl, type LinkOpener } from '../src/external-link';

function opener(desktop: boolean, shell: 'ok' | 'missing' | 'throws' | 'rejects' = 'ok') {
	const calls: string[] = [];
	const value: LinkOpener = {
		desktop,
		loadShell: async () => {
			if (shell === 'missing') return null;
			if (shell === 'throws') throw new Error('No electron');
			return {
				openExternal: async (url) => {
					if (shell === 'rejects') throw new Error('Failed');
					calls.push(`shell ${url}`);
				},
			};
		},
		windowOpen: (url) => calls.push(`window ${url}`),
	};
	return { value, calls };
}

const login = 'https://cloud.picgo.app/?callback=obsidian%3A%2F%2Fpicgo-auth&state=s&challenge=c&source=obsidian';

describe('openInBrowser', () => {
	it('uses the system browser through the Electron shell on desktop', async () => {
		const { value, calls } = opener(true);
		expect(await openInBrowser(login, value)).toBe('shell');
		expect(calls).toEqual([`shell ${login}`]);
	});

	it('falls back to window.open on mobile without touching the shell', async () => {
		const { value, calls } = opener(false);
		let loaded = false;
		value.loadShell = async () => {
			loaded = true;
			return null;
		};
		expect(await openInBrowser('https://cloud.picgo.app/profile', value)).toBe('window');
		expect(calls).toEqual(['window https://cloud.picgo.app/profile']);
		expect(loaded).toBe(false);
	});

	it.each(['missing', 'throws', 'rejects'] as const)('falls back to window.open when the shell %s', async (shell) => {
		const { value, calls } = opener(true, shell);
		expect(await openInBrowser('https://picgo.app/p/x', value)).toBe('window');
		expect(calls).toEqual(['window https://picgo.app/p/x']);
	});

	it.each(['javascript:alert(1)', 'file:///etc/passwd', 'obsidian://open', 'not a url'])('never opens %s', async (url) => {
		const { value, calls } = opener(true);
		expect(await openInBrowser(url, value)).toBe('refused');
		expect(calls).toEqual([]);
		expect(webUrl(url)).toBeNull();
	});
});

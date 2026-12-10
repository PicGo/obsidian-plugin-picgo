import { TFile, type Plugin } from 'obsidian';
import { t, type MessageKey } from '../i18n';
import { httpUrlOrNull } from '../publish/binding';
import { bindingOf } from './vault-adapter';
import { copyToClipboard, runPublish, runWithdraw } from './publish-command';
import { openExternal, showNotice } from './notices';
import type { Session } from './session';

function isMarkdown(file: TFile | null): file is TFile {
	return file !== null && file.extension === 'md';
}

/**
 * A command that is available when the active file is a Markdown note (and, if asked, has a page).
 * Whatever `run` throws is reported under a fixed label instead of being dropped.
 */
function addNoteCommand(
	plugin: Plugin,
	session: Session,
	spec: { id: string; name: MessageKey; needsPage: boolean },
	run: (file: TFile, pageId: string | null) => void | Promise<void>,
): void {
	plugin.addCommand({
		id: spec.id,
		name: t(spec.name),
		checkCallback: (checking) => {
			const file = plugin.app.workspace.getActiveFile();
			if (!isMarkdown(file)) return false;
			const pageId = bindingOf(plugin.app, file).pageId;
			if (spec.needsPage && pageId === null) return false;
			if (!checking) void session.attempt(`command ${spec.id} failed`, () => run(file, pageId));
			return true;
		},
	});
}

export function registerCommands(plugin: Plugin, session: Session): void {
	const app = plugin.app;

	addNoteCommand(plugin, session, { id: 'publish-note', name: 'command.publish', needsPage: false }, (file) =>
		runPublish(session, file),
	);

	addNoteCommand(plugin, session, { id: 'copy-page-link', name: 'command.copyLink', needsPage: true }, async (file) => {
		const url = bindingOf(app, file).url;
		if (url === null) {
			showNotice(t('page.noUrl'));
			return;
		}
		showNotice(t((await copyToClipboard(url)) ? 'page.linkCopied' : 'page.copyFailed'));
	});

	addNoteCommand(plugin, session, { id: 'open-page', name: 'command.openPage', needsPage: true }, (file) => {
		const url = bindingOf(app, file).url;
		if (url === null) {
			showNotice(t('page.noUrl'));
			return;
		}
		// `picgo-url` is plain text the user can edit; only a web address may reach the browser.
		const safe = httpUrlOrNull(url);
		if (safe === null) showNotice(t('page.invalidUrl'));
		else openExternal(safe);
	});

	addNoteCommand(plugin, session, { id: 'edit-in-portal', name: 'command.editInPortal', needsPage: true }, (_file, pageId) => {
		if (pageId !== null) openExternal(`${session.portalOrigin}/pages/${encodeURIComponent(pageId)}`);
	});

	addNoteCommand(plugin, session, { id: 'withdraw-page', name: 'command.withdraw', needsPage: true }, (file) =>
		runWithdraw(session, file),
	);

	const publishFromMenu = (file: TFile) => void session.attempt('menu publish failed', () => runPublish(session, file));

	plugin.registerEvent(
		app.workspace.on('file-menu', (menu, file) => {
			if (!(file instanceof TFile) || !isMarkdown(file)) return;
			menu.addItem((item) => item.setTitle(t('menu.publish')).setIcon('upload').onClick(() => publishFromMenu(file)));
		}),
	);

	plugin.registerEvent(
		app.workspace.on('editor-menu', (menu, _editor, info) => {
			const file = info.file;
			if (!isMarkdown(file)) return;
			menu.addItem((item) => item.setTitle(t('menu.publish')).setIcon('upload').onClick(() => publishFromMenu(file)));
		}),
	);
}

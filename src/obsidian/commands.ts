import { TFile, type Plugin } from 'obsidian';
import { t, type MessageKey } from '../i18n';
import { bindingOf } from './vault-adapter';
import { copyToClipboard, runPublish, runWithdraw } from './publish-command';
import { openExternal, showNotice } from './notices';
import type { Session } from './session';

function isMarkdown(file: TFile | null): file is TFile {
	return file !== null && file.extension === 'md';
}

/** A command that is available when the active file is a Markdown note (and, if asked, has a page). */
function addNoteCommand(
	plugin: Plugin,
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
			if (!checking) void run(file, pageId);
			return true;
		},
	});
}

export function registerCommands(plugin: Plugin, session: Session): void {
	const app = plugin.app;

	addNoteCommand(plugin, { id: 'publish-note', name: 'command.publish', needsPage: false }, (file) =>
		runPublish(session, file),
	);

	addNoteCommand(plugin, { id: 'copy-page-link', name: 'command.copyLink', needsPage: true }, async (file) => {
		const url = bindingOf(app, file).url;
		if (url === null) {
			showNotice(t('page.noUrl'));
			return;
		}
		showNotice(t((await copyToClipboard(url)) ? 'page.linkCopied' : 'page.copyFailed'));
	});

	addNoteCommand(plugin, { id: 'open-page', name: 'command.openPage', needsPage: true }, (file) => {
		const url = bindingOf(app, file).url;
		if (url === null) showNotice(t('page.noUrl'));
		else openExternal(url);
	});

	addNoteCommand(plugin, { id: 'edit-in-portal', name: 'command.editInPortal', needsPage: true }, (_file, pageId) => {
		if (pageId !== null) openExternal(`${session.portalOrigin}/pages/${encodeURIComponent(pageId)}`);
	});

	addNoteCommand(plugin, { id: 'withdraw-page', name: 'command.withdraw', needsPage: true }, (file) =>
		runWithdraw(session, file),
	);

	plugin.registerEvent(
		app.workspace.on('file-menu', (menu, file) => {
			if (!(file instanceof TFile) || !isMarkdown(file)) return;
			menu.addItem((item) => item.setTitle(t('menu.publish')).setIcon('upload').onClick(() => void runPublish(session, file)));
		}),
	);

	plugin.registerEvent(
		app.workspace.on('editor-menu', (menu, _editor, info) => {
			const file = info.file;
			if (!isMarkdown(file)) return;
			menu.addItem((item) => item.setTitle(t('menu.publish')).setIcon('upload').onClick(() => void runPublish(session, file)));
		}),
	);
}

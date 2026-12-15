import { FileSystemAdapter, normalizePath, type App } from 'obsidian';
import { t } from '../i18n';
import type { Staging } from '../publish/local-pages';
import { ask } from './confirm-modal';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const folder = (app: App) => normalizePath(`${app.vault.configDir}/plugins/picgo/staging`);

export async function cleanupStaging(app: App): Promise<void> {
	const adapter = app.vault.adapter;
	if (!(adapter instanceof FileSystemAdapter) || !(await adapter.exists(folder(app)))) return;
	const { files } = await adapter.list(folder(app));
	for (const path of files) {
		if (path.endsWith('.md') && uuid.test(path.slice(folder(app).length + 1, -3))) await adapter.remove(path);
	}
}

export function stageFor(app: App, notePath: string): Staging | null {
	const adapter = app.vault.adapter;
	if (!(adapter instanceof FileSystemAdapter)) return null;
	const key = `picgo-pending-page:${notePath}`;
	const saved: unknown = app.loadLocalStorage(key);
	const task = typeof saved === 'string' && uuid.test(saved) ? saved : crypto.randomUUID();
	const path = `${folder(app)}/${task}.md`;
	return {
		pending: () => app.loadLocalStorage(key) === task,
		mark: (active) => app.saveLocalStorage(key, active ? task : null),
		async write(text) {
			if (!(await adapter.exists(folder(app)))) await adapter.mkdir(folder(app));
			if (await adapter.exists(path)) throw new Error('Staging file exists');
			await adapter.write(path, text);
			return adapter.getFullPath(path);
		},
		remove: () => adapter.remove(path),
		confirmRecovery: (id) =>
			ask(app, {
				title: t('route.bind'),
				render: (el) => el.createEl('p', { text: id ? t('route.restore', { id }) : t('route.pending') }),
				choices: [
					{ label: t(id ? 'route.bind' : 'route.forget'), value: true },
					{ label: t('confirm.cancel'), value: false },
				],
				dismissed: false,
			}),
	};
}

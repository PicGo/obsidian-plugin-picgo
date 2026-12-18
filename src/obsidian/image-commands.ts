import { TFile, type App, type Editor, type Plugin } from 'obsidian';
import { MAX_UPLOAD_BYTES } from '../constants';
import { t } from '../i18n';
import { imageRefs } from '../images/references';
import { processImages } from '../images/batch';
import { imageOptions, OPTIONS_KEY } from '../images/options';
import { sha256Hex } from '../publish/hash';
import { ask } from './confirm-modal';
import { copyToClipboard } from './publish-command';
import { createLinkResolver } from './vault-adapter';
import { applyEdits } from './editor-edits';
import { ProgressNotice, showNotice } from './notices';
import { providers } from './providers';
import { explainNoUpload } from './sign-in';
import type { Session } from './session';
import { insertPlaceholders, uploadPlaceholders } from './uploading';
import {
	fetchImage,
	isImage,
	knownImages,
	localLink,
	rememberImage,
	remoteTarget,
	saveAttachment,
	temporaryImage,
	uploadVaultImage,
} from './image-files';

type Action = 'upload' | 'download' | 'relay';
export function optionsOf(app: App) {
	return imageOptions(app.loadLocalStorage(OPTIONS_KEY));
}
export function confirmImages(app: App, title: string, labels: string[], upload: boolean) {
	return ask(app, {
		title,
		render(el) {
			if (upload) el.createEl('p', { text: t('confirm.uploadsNote') });
			const list = el.createEl('ul');
			for (const text of labels) list.createEl('li', { text });
		},
		choices: [
			{ label: t('confirm.cancel'), value: false },
			{ label: t('images.continue'), value: true, cta: true },
		],
		dismissed: false,
	});
}

async function offerTrash(app: App, files: Map<TFile, string>) {
	const candidates = [...files.keys()];
	if (
		!candidates.length ||
		!(await confirmImages(
			app,
			t('images.trash'),
			candidates.map((f) => f.path),
			false,
		))
	)
		return;
	for (const file of candidates) {
		// Do not trust a stale cache or remove a changed file. The note must have been indexed after writeback.
		if (
			app.vault.getFileByPath(file.path) !== file ||
			(await sha256Hex(await app.vault.readBinary(file))) !== files.get(file)
		)
			continue;
		if (app.vault.getMarkdownFiles().some((note) => !app.metadataCache.getFileCache(note))) continue;
		if (Object.values(app.metadataCache.resolvedLinks).some((links) => links[file.path])) continue;
		if (
			Object.values(app.metadataCache.unresolvedLinks).some((links) =>
				Object.keys(links).some((path) => path.split('/').pop() === file.name),
			)
		)
			continue;
		// Follows the user's "Deleted files" preference (system trash, vault .trash or permanent).
		await app.fileManager.trashFile(file);
	}
}

export async function runImages(
	session: Session,
	file: TFile,
	action: Action,
	config: {
		automatic?: boolean;
		snapshot?: string;
		only?: TFile;
		written?: (text: string) => void;
		allowed?: () => boolean;
	} = {},
) {
	const { app } = session;
	const options = optionsOf(app);
	const active = app.workspace.activeEditor;
	const editor = active?.file === file ? active.editor : null;
	const source = editor?.getValue() ?? (await app.vault.read(file));
	if (config.snapshot !== undefined && config.snapshot !== source) return;
	const resolver = createLinkResolver(app, file.path);
	const known = action === 'download' ? undefined : knownImages(session);
	const files = new Map<string, TFile>();
	const remote = new Map<string, URL>();
	const refs = imageRefs(source);
	for (const { target } of refs) {
		if (/^[a-z][\w+.-]*:/i.test(target)) {
			if (config.only || (action === 'upload' && !options.network)) continue;
			const url = remoteTarget(target, options, known);
			if (url) remote.set(target, url);
		} else if (action === 'upload') {
			const resolved = resolver.file(target);
			const image = resolved && app.vault.getFileByPath(resolved.vaultPath);
			if (image && isImage(image.name) && (!config.only || image === config.only)) files.set(target, image);
		}
	}
	const labels = [...new Set([...Array.from(files.values(), (f) => f.path), ...remote.keys()])];
	if (!labels.length && !config.only) {
		if (!config.automatic) showNotice(t('images.none'));
		return;
	}
	const services = action === 'download' ? null : await providers(session);
	if (services && !services.routes.upload) {
		const again = () => session.exclusive(() => runImages(session, file, action, config));
		await explainNoUpload(session, services.routes, config.automatic ? undefined : again);
		return;
	}
	if (!labels.length) {
		if (config.only && services) await copyUploaded(session, config.only, services);
		else if (!config.automatic) showNotice(t('images.none'));
		return;
	}
	const title = t(`images.${action}`) + (services?.routes.upload ? ` · ${t(`route.${services.routes.upload}`)}` : '');
	if (!config.automatic && !(await confirmImages(app, title, labels, !!services))) return;
	const unchanged = () =>
		!editor ||
		(app.workspace.activeEditor?.file === file &&
			app.workspace.activeEditor.editor === editor &&
			editor.getValue() === source);
	if (!unchanged() || config.allowed?.() === false) return;
	const cleanup = new Map<TFile, string>();
	const originals = new Map<TFile, string>();
	const progress = new ProgressNotice();
	const total = new Set(refs.map((r) => r.target).filter((target) => files.has(target) || remote.has(target))).size;
	let current = 0;
	let result: Awaited<ReturnType<typeof processImages>>;
	try {
		result = await processImages(
			source,
			options,
			(target) => files.has(target) || remote.has(target),
			async (target) => {
				if (config.allowed?.() === false || !unchanged()) throw new Error('Operation cancelled');
				if (!config.automatic) progress.update(action === 'download' ? 'images.downloadProgress' : 'images.progress', { current: ++current, total });
				const existing = files.get(target);
				if (existing && services) {
					const { url, digest } = await uploadVaultImage(session, services, existing);
					originals.set(existing, digest);
					return url;
				}
				const image = await fetchImage(remote.get(target)!);
				if (!services) return localLink((await saveAttachment(app, file, image)).path);
				if (config.allowed?.() === false) throw new Error('Operation cancelled');
				const temp = await temporaryImage(app, options.temporary, image);
				const url = await services.upload(image);
				rememberImage(session, url);
				cleanup.set(temp, await sha256Hex(image.bytes));
				return url;
			},
		);
	} finally {
		progress.hide();
	}
	if (result.text !== source) {
		if (!unchanged() || config.allowed?.() === false) {
			showNotice(t('images.changed'));
			return;
		}
		config.written?.(result.text);
		// Only the changed image links are replaced, so the cursor and scroll position stay put.
		if (editor) applyEdits(editor, result.edits);
		else
			await app.vault.process(file, (current) => {
				if (current !== source) throw new Error('Note changed');
				return result.text;
			});
		for (const [temp, digest] of cleanup) {
			if (
				temp.path.startsWith(options.temporary + '/') &&
				(await sha256Hex(await app.vault.readBinary(temp))) === digest
			)
				await app.fileManager.trashFile(temp);
		}
		if (options.trash && !config.automatic && !result.failed) await offerTrash(app, originals);
	}
	showNotice(t('images.done', { done: result.urls.size, failed: result.failed, skipped: result.skipped }));
	if (result.failed) showNotice(t('images.kept'));
}

async function copyUploaded(session: Session, file: TFile, services: Awaited<ReturnType<typeof providers>>) {
	if (!services.routes.upload) {
		const again = () => session.exclusive(async () => copyUploaded(session, file, await providers(session)));
		await explainNoUpload(session, services.routes, again);
		return;
	}
	if (!(await confirmImages(session.app, t('images.single'), [file.path], true))) return;
	const { url } = await uploadVaultImage(session, services, file);
	showNotice(t((await copyToClipboard(url)) ? 'page.linkCopied' : 'page.copyFailed'));
}

export async function insertFiles(session: Session, file: TFile, editor: Editor, files: File[]) {
	const { app } = session;
	const source = editor.getValue();
	const services = await providers(session);
	if (!services.routes.upload) {
		await explainNoUpload(session, services.routes, () => session.exclusive(() => insertFiles(session, file, editor, files)));
		return;
	}
	const valid = files.filter((item) => {
		if (item.size <= MAX_UPLOAD_BYTES && isImage(item.name)) return true;
		showNotice(t('error.fileTooLargeLocal', { name: item.name }));
		return false;
	});
	if (
		!valid.length ||
		!(await confirmImages(
			app,
			`${t('images.picker')} · ${t(`route.${services.routes.upload}`)}`,
			valid.map((f) => f.name),
			true,
		))
	)
		return;
	if (app.workspace.activeEditor?.file !== file || editor.getValue() !== source) {
		showNotice(t('images.changed'));
		return;
	}
	const placeholders = insertPlaceholders(editor, valid);
	await uploadPlaceholders(session, file, valid, placeholders, () => true, services);
}

export function registerImages(plugin: Plugin, session: Session) {
	const app = plugin.app;
	for (const action of ['upload', 'download', 'relay', 'picker'] as const) {
		plugin.addCommand({
			id: `images-${action}`,
			name: t(`images.${action}`),
			editorCallback: (editor, info) => {
				const file = info.file;
				if (!file) return;
				if (action !== 'picker') {
					void session.attempt('image command', () =>
						session.exclusive(() => runImages(session, file, action)),
					);
					return;
				}
				const input = createEl('input', { type: 'file' });
				input.multiple = true;
				input.accept = 'image/*';
				input.onchange = () =>
					void session.attempt('pick images', () =>
						session.exclusive(() => insertFiles(session, file, editor, Array.from(input.files ?? []))),
					);
				input.click();
			},
		});
	}
	plugin.registerEvent(
		app.workspace.on('file-menu', (menu, file) => {
			if (!(file instanceof TFile) || !isImage(file.name)) return;
			menu.addItem((item) =>
				item
					.setTitle(t('images.single'))
					.setIcon('upload')
					.onClick(() => {
						void session.attempt('image menu', () =>
							session.exclusive(async () => {
								const note = app.workspace.getActiveFile();
								if (note?.extension === 'md') await runImages(session, note, 'upload', { only: file });
								else await copyUploaded(session, file, await providers(session));
							}),
						);
					}),
			);
		}),
	);
}

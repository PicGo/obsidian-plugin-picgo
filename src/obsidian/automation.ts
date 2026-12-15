import { getFrontMatterInfo, parseYaml, type Editor, type Plugin, type TAbstractFile, type TFile } from 'obsidian';
import { ClippingQueue, allowed, intercept, watch } from '../images/automation';
import { processImages } from '../images/batch';
import { imageLink } from '../images/references';
import { MAX_UPLOAD_BYTES } from '../constants';
import { t } from '../i18n';
import { optionsOf, runImages } from './image-commands';
import {
	fetchImage,
	isImage,
	knownImages,
	localLink,
	rememberImage,
	remoteTarget,
	saveAttachment,
} from './image-files';
import { showNotice } from './notices';
import { providers, unavailable } from './providers';
import type { Session } from './session';

function optedIn(source: string) {
	try {
		const info = getFrontMatterInfo(source);
		if (!info.exists) return !/^\uFEFF?---[ \t]*\r?\n/.test(source);
		return !info.frontmatter.trim() || allowed(parseYaml(info.frontmatter));
	} catch {
		return false;
	}
}

async function paste(
	session: Session,
	file: TFile,
	editor: Editor,
	files: File[],
	text: string,
	enabled: () => boolean,
) {
	const { app } = session;
	const options = optionsOf(app);
	const start = editor.getCursor('from');
	const offset = editor.posToOffset(start);
	// Put text in immediately, so a slow or failed transfer never discards it.
	if (text) editor.replaceSelection(text);
	const snapshot = editor.getValue();
	const end = text ? editor.offsetToPos(offset + text.length) : editor.getCursor('to');
	const current = () => enabled() && app.workspace.activeEditor?.file === file && editor.getValue() === snapshot;
	const services = await providers(session);
	const links: string[] = [];
	if (!services.routes.upload) showNotice(unavailable(services.routes));
	if (text) {
		let body = text;
		if (!files.length && services.routes.upload) {
			const known = knownImages(session);
			const result = await processImages(
				text,
				options,
				(target) => !!remoteTarget(target, options, known),
				async (target) => {
					if (!current() || !optionsOf(app).network) throw new Error('Paste changed');
					const image = await fetchImage(remoteTarget(target, options, known)!);
					if (!current() || !optionsOf(app).network) throw new Error('Paste changed');
					const url = await services.upload(image);
					rememberImage(session, url);
					return url;
				},
			);
			body = result.text;
			if (result.failed)
				showNotice(
					t('images.done', { done: result.urls.size, failed: result.failed, skipped: result.skipped }),
				);
		}
		links.push(body);
	}
	for (const item of files) {
		const image = { fileName: item.name, bytes: await item.arrayBuffer(), contentType: item.type || null };
		let url: string;
		try {
			if (!current()) throw new Error('Paste changed');
			url = await services.upload(image);
			rememberImage(session, url);
		} catch {
			url = localLink((await saveAttachment(app, file, image)).path);
			if (services.routes.upload) showNotice(t('images.kept'));
		}
		links.push(imageLink({ alt: item.name }, url, options));
	}
	const replacement = links.join('\n');
	if (replacement === text) return;
	if (current()) editor.replaceRange(replacement, start, end);
	else showNotice(t('images.changed') + '\n' + links.slice(text ? 1 : 0).join('\n'));
}

export function registerAutomation(plugin: Plugin, session: Session) {
	const { app } = session;
	let active = true;
	const handle = (
		event: ClipboardEvent | DragEvent,
		editor: Editor,
		file: TFile | null,
		kind: 'paste' | 'drop',
		data: DataTransfer | null,
	) => {
		if (!active || session.busy || event.defaultPrevented || !file || !data || file.extension !== 'md') return;
		const options = optionsOf(app);
		if (!options[kind] || !optedIn(editor.getValue())) return;
		const files = Array.from(data.files);
		if (files.some((f) => !isImage(f.name) || f.size > MAX_UPLOAD_BYTES)) return;
		const text = kind === 'paste' ? data.getData('text/plain').replace(/\r\n?/g, '\n') : '';
		if (!files.length && (!options.network || !text.includes('!['))) return;
		const source = editor.getValue();
		const before = source.slice(0, editor.posToOffset(editor.getCursor('from')));
		const after = source.slice(editor.posToOffset(editor.getCursor('to')));
		if (!intercept(options, kind, files.length, text, { before, after })) return;
		event.preventDefault();
		const enabled = () => active && optionsOf(app)[kind] && optedIn(editor.getValue());
		void session.attempt('automatic image upload', () =>
			session.exclusive(() => paste(session, file, editor, files, text, enabled)),
		);
	};
	plugin.registerEvent(
		app.workspace.on('editor-paste', (event, editor, info) =>
			handle(event, editor, info.file, 'paste', event.clipboardData),
		),
	);
	plugin.registerEvent(
		app.workspace.on('editor-drop', (event, editor, info) =>
			handle(event, editor, info.file, 'drop', event.dataTransfer),
		),
	);
	const queue = new ClippingQueue((path) =>
		session.attempt('clipping', async () => {
			const file = app.vault.getFileByPath(path);
			const authorized = () => active && watch(optionsOf(app), path) && file?.path === path;
			if (!file || !authorized()) return;
			if (session.busy) {
				queue.schedule(path, optionsOf(app).delay);
				return;
			}
			await session.exclusive(async () => {
				const view = app.workspace.activeEditor;
				const text = view?.file === file && view.editor ? view.editor.getValue() : await app.vault.read(file);
				if (queue.isOwn(path, text) || !optedIn(text) || !authorized()) return;
				await runImages(session, file, 'relay', {
					automatic: true,
					snapshot: text,
					allowed: authorized,
					written: (value) => queue.written(path, value),
				});
			});
		}),
	);
	const schedule = (file: TAbstractFile) => {
		const opts = optionsOf(app);
		if (watch(opts, file.path)) queue.schedule(file.path, opts.delay);
	};
	app.workspace.onLayoutReady(() => {
		if (!active) return;
		plugin.registerEvent(app.vault.on('create', schedule));
		plugin.registerEvent(app.vault.on('modify', schedule));
	});
	plugin.register(() => {
		active = false;
		queue.dispose();
	});
}

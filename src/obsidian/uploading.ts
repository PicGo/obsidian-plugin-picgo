import { MarkdownView, type App, type Editor, type TFile } from 'obsidian';
import { t } from '../i18n';
import { pendingInsertion, placeholderId, replacePlaceholder, uploadingText } from '../images/placeholder';
import { imageOptions, OPTIONS_KEY } from '../images/options';
import { imageLink } from '../images/references';
import { isKnownError } from '../publish/user-error';
import { localLink, rememberImage, saveAttachment, type Services } from './image-files';
import { insertText, replaceInEditor } from './editor-edits';
import { showNotice } from './notices';
import { providers } from './providers';
import { explainNoUpload } from './sign-in';
import type { Session } from './session';

/** An editor that shows `file` right now, if any. */
function openEditor(app: App, file: TFile): Editor | null {
	for (const leaf of app.workspace.getLeavesOfType('markdown')) {
		if (leaf.view instanceof MarkdownView && leaf.view.file === file) return leaf.view.editor;
	}
	return null;
}

/**
 * Replaces the placeholder wherever the note is now: in an open editor (keeping undo, the cursor and the scroll
 * position), else in the file. False when the user removed the placeholder in the meantime.
 */
async function fill(app: App, file: TFile, placeholder: string, replacement: string): Promise<boolean> {
	const editor = openEditor(app, file);
	// Only the placeholder's own range changes; the cursor and selections stay where the user is.
	if (editor) return replaceInEditor(editor, placeholder, replacement);
	if (app.vault.getFileByPath(file.path) !== file) return false;
	let found = false;
	await app.vault.process(file, (text) => {
		const next = replacePlaceholder(text, placeholder, replacement);
		found = next !== null;
		return next ?? text;
	});
	return found;
}

/**
 * Puts one uploading placeholder per image, in order, after `text` if any: at `offset` (where something was dropped)
 * or else at the selection, like a paste. Returns them in the order of `files`.
 */
export function insertPlaceholders(editor: Editor, files: File[], text = '', offset?: number | null): string[] {
	const placeholders = files.map(() => uploadingText(t('images.uploading'), placeholderId(crypto.getRandomValues(new Uint8Array(8)))));
	insertText(editor, pendingInsertion(text, placeholders), offset);
	return placeholders;
}

/**
 * Uploads each image and swaps its placeholder for the link. An image that cannot be uploaded is saved in the
 * vault instead, so it is never lost. Links whose placeholder was deleted are shown in a notice.
 */
export async function uploadPlaceholders(
	session: Session,
	file: TFile,
	files: File[],
	placeholders: string[],
	enabled: () => boolean = () => true,
	known?: Services,
): Promise<void> {
	const { app } = session;
	const options = imageOptions(app.loadLocalStorage(OPTIONS_KEY));
	let services: Services | null = known ?? null;
	let problem: unknown = null;
	if (!services) {
		try {
			services = await providers(session);
		} catch (error) {
			problem = error;
		}
	}
	// The images are kept in the vault below; the notice says why and offers the sign-in when that is the reason.
	if (services && !services.routes.upload) await explainNoUpload(session, services.routes);
	const orphans: string[] = [];
	let failed = 0;
	for (const [index, item] of files.entries()) {
		const placeholder = placeholders[index]!;
		const image = { fileName: item.name, bytes: await item.arrayBuffer(), contentType: item.type || null };
		let link = '';
		try {
			if (!services?.routes.upload || !enabled()) throw new Error('Not uploading');
			const url = await services.upload(image);
			rememberImage(session, url);
			link = imageLink({ alt: item.name }, url, options);
		} catch (error) {
			if (services?.routes.upload && enabled()) {
				failed++;
				problem ??= error;
			}
			try {
				link = imageLink({ alt: item.name }, localLink((await saveAttachment(app, file, image)).path), options);
			} catch {
				link = '';
			}
		}
		if (!(await fill(app, file, placeholder, link)) && link) orphans.push(link);
	}
	if (problem && isKnownError(problem)) session.reportError(problem, 'image upload failed');
	if (failed || (problem && !services)) showNotice(t('images.failed'));
	if (orphans.length) showNotice(`${t('images.changed')}\n${orphans.join('\n')}`);
}

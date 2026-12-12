import type { TFile } from 'obsidian';
import { obsidianTransport } from '../api/transport-obsidian';
import { t } from '../i18n';
import { publishNote, withdrawNote } from '../publish/flow';
import { sha256Hex } from '../publish/hash';
import { confirmWithdraw, ModalPublishUi } from './confirm-modal';
import { ProgressNotice, showNotice } from './notices';
import type { Session } from './session';
import { VaultNoteAccess } from './vault-adapter';

const SUCCESS_NOTICE_MS = 10000;

async function copyToClipboard(text: string): Promise<boolean> {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch {
		return false;
	}
}

/** Publishes `file`: confirmation dialogs, progress in one notice, link copied on success. */
export async function runPublish(session: Session, file: TFile): Promise<void> {
	if (!session.isSignedIn()) {
		session.requireSignIn();
		return;
	}
	await session.exclusive(async () => {
		const progress = new ProgressNotice();
		const note = new VaultNoteAccess(session.app, file);
		try {
			const outcome = await publishNote({
				client: session.client(),
				transport: obsidianTransport,
				note,
				ui: new ModalPublishUi(session.app, progress),
				data: session.data,
				saveData: () => session.saveData(),
				newId: () => crypto.randomUUID(),
				nonce: () => crypto.randomUUID().replace(/-/g, '').slice(0, 16),
				sha256: sha256Hex,
			});
			progress.hide();
			if (outcome.kind === 'cancelled') return;

			const copied = await copyToClipboard(outcome.url);
			let message = t(copied ? 'publish.done' : 'publish.doneNoCopy');
			if (outcome.cacheWindowSeconds > 0) {
				message += ` ${t('publish.cacheDelay', { minutes: Math.ceil(outcome.cacheWindowSeconds / 60) })}`;
			}
			showNotice(message, [{ label: t('link.openInBrowser'), url: outcome.url }], SUCCESS_NOTICE_MS);
		} catch (error) {
			progress.hide();
			session.reportError(error, 'publish failed');
		}
	});
}

/** Takes the page of `file` offline after the user confirmed. */
export async function runWithdraw(session: Session, file: TFile): Promise<void> {
	if (!session.isSignedIn()) {
		session.requireSignIn();
		return;
	}
	await session.exclusive(async () => {
		const progress = new ProgressNotice();
		try {
			// Inside the guard and the boundary: the dialog stays open while no publish or sign-out can start.
			if (!(await confirmWithdraw(session.app))) return;
			progress.update('progress.withdrawing');
			const result = await withdrawNote({
				client: session.client(),
				note: new VaultNoteAccess(session.app, file),
				data: session.data,
				saveData: () => session.saveData(),
				newId: () => crypto.randomUUID(),
			});
			progress.hide();
			showNotice(t(result === 'withdrawn' ? 'withdraw.done' : 'withdraw.notPublished'));
		} catch (error) {
			progress.hide();
			session.reportError(error, 'withdraw failed');
		}
	});
}

export { copyToClipboard };

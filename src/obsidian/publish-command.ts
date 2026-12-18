import type { TFile } from 'obsidian';
import { obsidianTransport } from '../api/transport-obsidian';
import { t } from '../i18n';
import { publishNote, withdrawNote } from '../publish/flow';
import { sha256Hex } from '../publish/hash';
import { confirmWithdraw, ModalPublishUi } from './confirm-modal';
import { ProgressNotice, showNotice } from './notices';
import type { Session } from './session';
import { VaultNoteAccess } from './vault-adapter';
import { providers, routeLabel, unavailable } from './providers';
import { stageFor } from './staging';
import { askToSignIn } from './sign-in';

async function pageServices(session: Session, note: VaultNoteAccess, purpose: 'publish' | 'withdraw', again: () => Promise<void>) {
	const id = note.binding().pageId;
	const staging = stageFor(session.app, note.path);
	const selected = await providers(session, id);
	const { routes, server } = selected;
	if (!staging && routes.pages === 'local') routes.pages = session.isSignedIn() ? 'cloud' : null;
	const local = routes.pages === 'local' && staging && server ? { server, staging, page:routes.page } : undefined;
	if (staging?.pending() && !local) {
		showNotice(t('route.pending'));
		return null;
	}
	if (!routes.pages) {
		// Pages always end up on PicGo Cloud: without the app's own sign-in, this device's account is the way there.
		if (!session.isSignedIn()) await askToSignIn(session, purpose, routes, again);
		else showNotice(unavailable(routes));
		return null;
	}
	const guard = () => {
		selected.guard();
		if (note.binding().pageId !== id) throw new Error('Binding changed');
	};
	guard();
	return { ...selected, local, routeLabel: routeLabel(routes), checkBinding:guard };
}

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
	await session.exclusive(async () => {
		const progress = new ProgressNotice();
		const note = new VaultNoteAccess(session.app, file);
		try {
			const services = await pageServices(session, note, 'publish', () => runPublish(session, file));
			if (!services) return;
			const outcome = await publishNote({
				...services,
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
	await session.exclusive(async () => {
		const progress = new ProgressNotice();
		try {
			const note = new VaultNoteAccess(session.app, file);
			const services = await pageServices(session, note, 'withdraw', () => runWithdraw(session, file));
			if (!services) return;
			if (!(await confirmWithdraw(session.app))) return;
			services.checkBinding();
			progress.update('progress.withdrawing');
			const result = await withdrawNote({
				...services,
				note,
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

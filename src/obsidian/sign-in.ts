import type { Routes } from '../api/local';
import type { LoginMode } from '../auth/login';
import { t } from '../i18n';
import { ask } from './confirm-modal';
import { showActionNotice, showNotice } from './notices';
import { unavailable } from './providers';
import type { Session } from './session';

type Purpose = 'publish' | 'withdraw' | 'images';

/**
 * Explains why the PicGo Cloud account is needed and starts the sign-in from the dialog. Once the sign-in succeeds,
 * `next` runs again, so the user lands back in what they were doing (a publish still asks for confirmation).
 */
export async function askToSignIn(session: Session, purpose: Purpose, routes: Routes, next: () => Promise<void>): Promise<void> {
	const choice = await ask<LoginMode | null>(session.app, {
		title: t('signin.title'),
		render: (el) => {
			el.createEl('p', { text: t(`signin.${purpose}`) });
			// Why the other route could not take over, e.g. the PicGo app is not running.
			if (routes.reason && routes.reason !== 'signin') el.createEl('p', { text: unavailable(routes) });
			if (purpose !== 'images' && routes.upload && routes.upload !== 'cloud') {
				el.createEl('p', { text: t('signin.imagesStay', { method: t(`route.${routes.upload}`) }) });
			}
			el.createEl('p', { text: t('signin.continue') });
		},
		choices: [
			{ label: t('confirm.cancel'), value: null },
			{ label: t('settings.signInManual'), value: 'manual' },
			{ label: t('settings.signIn'), value: 'app', cta: true },
		],
		dismissed: null,
	});
	if (choice) await session.signInThen(choice, next);
}

/** A notice with a Sign in button, for automatic uploads that must not open a dialog. */
export function signInNotice(session: Session): void {
	showActionNotice(t('route.signin'), [
		{ label: t('settings.signIn'), run: () => void session.attempt('sign-in start failed', () => session.startLogin('app')) },
	]);
}

/** Tells the user why images cannot be uploaded; offers the sign-in when that is all that is missing. */
export async function explainNoUpload(session: Session, routes: Routes, next?: () => Promise<void>): Promise<void> {
	if (routes.reason === 'signin' && !session.isSignedIn()) {
		if (next) await askToSignIn(session, 'images', routes, next);
		else signInNotice(session);
		return;
	}
	showNotice(unavailable(routes));
}

import { Platform, Setting } from 'obsidian';
import { CoreError } from '../api/core';
import { checkApp, type AppCheck } from '../api/local';
import { t } from '../i18n';
import {
	DEFAULT_CORE_COMMAND,
	DEFAULT_UPLOAD_ROUTE,
	insecureRemote,
	LS_CORE_COMMAND,
	LS_CORE_CONFIG,
	LS_LEGACY_PORT,
	LS_REMOTE,
	LS_REMOTE_ROUTE,
	LS_UPLOAD_ROUTE,
	parseRemoteRoute,
	parseUploadRoute,
} from '../upload-mode';
import { docsDescription, showNotice } from './notices';
import {
	coreSettings,
	coreUploader,
	localRoute,
	localServer,
	REMOTE_SECRET_ID,
	remoteMode,
	routeLabel,
	secretId,
	unavailable,
	uploadRoute,
} from './providers';
import type { Session } from './session';

function secretSetting(el: HTMLElement, session: Session, id: () => string, name: string): void {
	const { app } = session;
	new Setting(el).setName(name).addText((text) => {
		text.inputEl.type = 'password';
		text.inputEl.autocomplete = 'off';
		text.inputEl.onfocus = () => text.setValue(app.secretStorage.getSecret(id()) ?? '');
		text.inputEl.onblur = () => text.setValue('');
		text.onChange((value) =>
			session.attempt('secret storage', () => {
				app.secretStorage.setSecret(id(), value.trim());
			}),
		);
	});
}

/** Upload route, server secret and connection check of the PicGo app, on this computer or a remote one. */
export function appSettings(el: HTMLElement, session: Session, refresh: () => void): void {
	const { app } = session;
	const remote = remoteMode(session);
	if (Platform.isDesktop) {
		new Setting(el)
			.setName(t('remote.toggle'))
			.setDesc(t('remote.toggleDesc'))
			.addToggle((toggle) =>
				toggle.setValue(remote).onChange((value) => {
					app.saveLocalStorage(LS_REMOTE, value || null);
					refresh();
				}),
			);
	}
	if (remote) {
		remoteSettings(el, session);
		return;
	}
	new Setting(el)
		.setName(t('route.route'))
		.setDesc(docsDescription(t('route.routeDesc'), 'serverUpload'))
		.addText((text) => {
			text.setPlaceholder(DEFAULT_UPLOAD_ROUTE).setValue(localRoute(session).href);
			text.inputEl.onchange = () => {
				const route = parseUploadRoute(text.getValue() || DEFAULT_UPLOAD_ROUTE);
				if (!route) {
					showNotice(t('route.routeInvalid'));
					text.setValue(localRoute(session).href);
					return;
				}
				app.saveLocalStorage(LS_UPLOAD_ROUTE, route.href);
				app.saveLocalStorage(LS_LEGACY_PORT, null);
				text.setValue(route.href);
			};
		});
	secretSetting(el, session, () => secretId(localRoute(session).port), t('route.secretLabel'));
	const status = new Setting(el).setName(t('route.check'));
	status.addButton((button) =>
		button.setButtonText(t('route.check')).onClick(() =>
			session.attempt('probe', async () => {
				status.setDesc(t('route.checking'));
				let result: AppCheck;
				try {
					result = await checkApp(await localServer(session), session.isSignedIn());
				} catch (error) {
					status.setDesc('');
					throw error;
				}
				if (!result.connected) {
					// Never the Cloud fallback here: the check is about the PicGo app.
					const reason = t(`route.${result.reason}`);
					status.setDesc(t('route.checkFailed', { reason }));
					showNotice(reason);
					return;
				}
				status.setDesc(t('route.connected', { routes: routeLabel(result.routes) }));
				// Connected, but pages cannot go through the app (not signed in there, too old, …).
				if (result.routes.reason) showNotice(unavailable(result.routes));
			}),
		),
	);
}

/**
 * A PicGo server on another computer. It only ever receives the files to upload, as multipart form data; this
 * plugin never sends it a heartbeat, a probe or a page request, so there is no connection check.
 */
function remoteSettings(el: HTMLElement, session: Session): void {
	const { app } = session;
	const route = new Setting(el).setName(t('remote.route'));
	const describe = () => {
		const current = uploadRoute(session);
		route.setDesc(current && insecureRemote(current) ? t('remote.insecure') : docsDescription(t('remote.routeDesc'), 'serverUpload'));
	};
	describe();
	route.addText((text) => {
		text.setPlaceholder('https://picgo.example.com/upload').setValue(uploadRoute(session)?.href ?? '');
		text.inputEl.onchange = () => {
			const raw = text.getValue().trim();
			const parsed = raw ? parseRemoteRoute(raw) : null;
			if (raw && !parsed) {
				showNotice(t('remote.invalid'));
				text.setValue(uploadRoute(session)?.href ?? '');
				return;
			}
			app.saveLocalStorage(LS_REMOTE_ROUTE, parsed?.href ?? null);
			text.setValue(parsed?.href ?? '');
			describe();
		};
	});
	secretSetting(el, session, () => REMOTE_SECRET_ID, t('remote.secret'));
}

/** Command and configuration file of PicGo-Core. */
export function coreSettingsUi(el: HTMLElement, session: Session): void {
	const { app } = session;
	new Setting(el)
		.setName(t('core.command'))
		.setDesc(t('core.commandDesc'))
		.addText((text) => {
			text.setPlaceholder(DEFAULT_CORE_COMMAND).setValue(coreSettings(session).command);
			text.inputEl.onchange = () => app.saveLocalStorage(LS_CORE_COMMAND, text.getValue().trim() || null);
		});
	new Setting(el)
		.setName(t('core.config'))
		.setDesc(t('core.configDesc'))
		.addText((text) => {
			text.setValue(coreSettings(session).config);
			text.inputEl.onchange = () => app.saveLocalStorage(LS_CORE_CONFIG, text.getValue().trim() || null);
		});
	const status = new Setting(el).setName(t('route.check'));
	status.addButton((button) =>
		button.setButtonText(t('route.check')).onClick(async () => {
			status.setDesc(t('route.checking'));
			try {
				const version = await (await coreUploader(session)).version();
				status.setDesc(t('core.found', { version }));
			} catch (error) {
				const reason = error instanceof CoreError ? error.reason : t('route.coreMissing');
				status.setDesc(t('core.notFound', { reason }));
				// A check, not an upload: its own wording.
				showNotice(t('core.checkFailed', { reason }));
			}
		}),
	);
}

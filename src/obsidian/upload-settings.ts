import { Setting } from 'obsidian';
import { CoreError } from '../api/core';
import { t } from '../i18n';
import {
	DEFAULT_CORE_COMMAND,
	DEFAULT_UPLOAD_ROUTE,
	LS_CORE_COMMAND,
	LS_CORE_CONFIG,
	LS_LEGACY_PORT,
	LS_UPLOAD_ROUTE,
	parseUploadRoute,
} from '../upload-mode';
import { showNotice } from './notices';
import { coreSettings, coreUploader, providers, routeLabel, secretId, unavailable, uploadRoute } from './providers';
import type { Session } from './session';

/** Upload route, server secret and connection check of the PicGo app. */
export function appSettings(el: HTMLElement, session: Session): void {
	const { app } = session;
	new Setting(el)
		.setName(t('route.route'))
		.setDesc(t('route.routeDesc'))
		.addText((text) => {
			text.setPlaceholder(DEFAULT_UPLOAD_ROUTE).setValue(uploadRoute(session).href);
			text.inputEl.onchange = () => {
				const route = parseUploadRoute(text.getValue() || DEFAULT_UPLOAD_ROUTE);
				if (!route) {
					showNotice(t('route.routeInvalid'));
					text.setValue(uploadRoute(session).href);
					return;
				}
				app.saveLocalStorage(LS_UPLOAD_ROUTE, route.href);
				app.saveLocalStorage(LS_LEGACY_PORT, null);
				text.setValue(route.href);
			};
		});
	new Setting(el).setName(t('route.secretLabel')).addText((text) => {
		text.inputEl.type = 'password';
		text.inputEl.autocomplete = 'off';
		text.inputEl.onfocus = () => text.setValue(app.secretStorage.getSecret(secretId(uploadRoute(session).port)) ?? '');
		text.inputEl.onblur = () => text.setValue('');
		text.onChange((value) =>
			session.attempt('secret storage', () => {
				app.secretStorage.setSecret(secretId(uploadRoute(session).port), value.trim());
			}),
		);
	});
	const status = new Setting(el).setName(t('route.check'));
	status.addButton((button) =>
		button.setButtonText(t('route.check')).onClick(() =>
			session.attempt('probe', async () => {
				const { routes } = await providers(session, null);
				status.setDesc(routeLabel(routes));
				if (routes.reason) showNotice(unavailable(routes));
			}),
		),
	);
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
			try {
				const version = await (await coreUploader(session)).version();
				status.setDesc(t('core.found', { version }));
			} catch (error) {
				status.setDesc('');
				showNotice(t('route.coreFailed', { reason: error instanceof CoreError ? error.reason : t('route.coreMissing') }));
			}
		}),
	);
}

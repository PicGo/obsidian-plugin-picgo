import { Platform, type Setting, type SettingDefinitionItem } from 'obsidian';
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
	LS_UPLOAD_MODE,
	LS_UPLOAD_ROUTE,
	parseRemoteRoute,
	parseUploadRoute,
	uploadModeOf,
	uploadModes,
} from '../upload-mode';
import type { ControlBinding } from './control-binding';
import { docsDescription, showNotice } from './notices';
import {
	coreSettings,
	coreUploader,
	localRoute,
	localServer,
	otherModesAvailable,
	REMOTE_SECRET_ID,
	remoteMode,
	routeLabel,
	secretId,
	unavailable,
	uploadMode,
	uploadRoute,
} from './providers';
import type { Session } from './session';

/**
 * Rows of the upload method. Every row is always defined and shown only for the method chosen on this device, so
 * a change of method only re-evaluates `visible`.
 */
export function uploadDefinitions(session: Session): SettingDefinitionItem[] {
	const mode = () => uploadMode(session);
	const local = () => mode() === 'app' && !remoteMode(session);
	const remote = () => mode() === 'app' && remoteMode(session);
	const core = () => mode() === 'core';
	const options = Object.fromEntries(
		uploadModes(Platform.isDesktop).map((option) => [
			option,
			t(option === 'app' && !Platform.isDesktop ? 'mode.appMobile' : `mode.${option}`),
		]),
	);
	return [
		{
			name: t('settings.uploadMode'),
			visible: () => otherModesAvailable(session),
			control: { type: 'dropdown', key: 'uploadMode', options },
		},
		// Mobile has no PicGo app of its own, so the PicGo app method there is always a remote server.
		{
			name: t('remote.toggle'),
			desc: t('remote.toggleDesc'),
			visible: () => Platform.isDesktop && mode() === 'app',
			control: { type: 'toggle', key: 'remote' },
		},
		{ name: t('route.route'), visible: local, render: (setting) => localRouteRow(setting, session) },
		{
			name: t('route.secretLabel'),
			visible: local,
			render: (setting) => secretRow(setting, session, () => secretId(localRoute(session).port)),
		},
		{ name: t('remote.route'), visible: remote, render: (setting) => remoteRouteRow(setting, session) },
		{ name: t('remote.secret'), visible: remote, render: (setting) => secretRow(setting, session, () => REMOTE_SECRET_ID) },
		{
			name: t('core.command'),
			desc: t('core.commandDesc'),
			visible: core,
			control: { type: 'text', key: 'coreCommand', placeholder: DEFAULT_CORE_COMMAND },
		},
		{ name: t('core.config'), desc: t('core.configDesc'), visible: core, control: { type: 'text', key: 'coreConfig' } },
		// One row for both checks: siblings are told apart by name. A remote server never gets a connection check.
		{
			name: t('route.check'),
			visible: () => local() || core(),
			render: (setting) => (core() ? coreCheckRow(setting, session) : appCheckRow(setting, session)),
		},
	];
}

/** The upload method controls, kept in device local storage. A new method or server mode rebuilds the tab. */
export function uploadBindings(session: Session): Record<string, ControlBinding> {
	const { app } = session;
	const text = (key: string, value: unknown) => {
		if (typeof value !== 'string') return false;
		app.saveLocalStorage(key, value.trim() || null);
		return false;
	};
	return {
		uploadMode: {
			get: () => uploadMode(session),
			set: (value) => {
				// Only this choice changes the mode; signing in or out never does.
				app.saveLocalStorage(LS_UPLOAD_MODE, uploadModeOf(value, Platform.isDesktop));
				return true;
			},
		},
		remote: {
			get: () => remoteMode(session),
			set: (value) => {
				if (typeof value !== 'boolean') return false;
				app.saveLocalStorage(LS_REMOTE, value || null);
				return true;
			},
		},
		coreCommand: { get: () => coreSettings(session).command, set: (value) => text(LS_CORE_COMMAND, value) },
		coreConfig: { get: () => coreSettings(session).config, set: (value) => text(LS_CORE_CONFIG, value) },
	};
}

function secretRow(setting: Setting, session: Session, id: () => string): void {
	const { app } = session;
	setting.addText((text) => {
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

/** Upload route of the PicGo app on this computer. Stored when the field is left, as a normalized loopback URL. */
function localRouteRow(setting: Setting, session: Session): void {
	const { app } = session;
	setting.setDesc(docsDescription(t('route.routeDesc'), 'serverUpload')).addText((text) => {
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
}

function appCheckRow(status: Setting, session: Session): void {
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
function remoteRouteRow(route: Setting, session: Session): void {
	const { app } = session;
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
}

function coreCheckRow(status: Setting, session: Session): void {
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

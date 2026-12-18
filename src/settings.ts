import { Platform, PluginSettingTab, type App, type Plugin, type Setting, type SettingDefinitionItem } from 'obsidian';
import { defaultDeviceName } from './device';
import { getEnvironment } from './env';
import { t, type MessageKey } from './i18n';
import type { ControlBinding } from './obsidian/control-binding';
import { imageBindings, imageDefinitions } from './obsidian/image-settings';
import { docsDescription, openExternal } from './obsidian/notices';
import { remoteMode, uploadMode } from './obsidian/providers';
import type { Session } from './obsidian/session';
import { uploadBindings, uploadDefinitions } from './obsidian/upload-settings';

/**
 * Declarative settings (Obsidian 1.13+), so they appear in the settings search. Every setting is stored on this
 * device or in secret storage, never in `data.json`, so the controls are bound by `getControlValue` and
 * `setControlValue`; rows with buttons or secrets render themselves.
 */
export class PicGoSettingTab extends PluginSettingTab {
	private readonly bindings: Record<string, ControlBinding>;

	constructor(
		app: App,
		plugin: Plugin,
		private readonly session: Session,
	) {
		super(app, plugin);
		this.bindings = {
			...uploadBindings(session),
			...imageBindings(app),
			deviceName: {
				get: () => session.deviceName(),
				set: (value) => {
					if (typeof value === 'string') session.setDeviceName(value);
					return false;
				},
			},
		};
		// Signing in or out, or switching environments, changes the account rows. Safe while the tab is closed.
		plugin.register(session.onAuthChange(() => this.update()));
	}

	getControlValue(key: string): unknown {
		return this.bindings[key]?.get();
	}

	setControlValue(key: string, value: unknown): void {
		if (this.bindings[key]?.set(value)) this.update();
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		const session = this.session;
		return [
			...uploadDefinitions(session),
			{
				type: 'group',
				heading: t('settings.cloudHeading'),
				items: [
					// A group has no description of its own; this row carries it.
					{ name: '', searchable: false, render: (setting) => void setting.setDesc(this.cloudDescription()) },
					{ name: t('settings.account'), render: (setting) => this.accountRow(setting) },
					{
						name: t('settings.deviceName'),
						desc: t('settings.deviceNameDesc'),
						control: { type: 'text', key: 'deviceName', placeholder: defaultDeviceName(Platform) },
					},
				],
			},
			...imageDefinitions(),
			{
				type: 'group',
				heading: t('settings.advanced'),
				items: [
					// No environment choice for users. Developers set `"environment": "staging"` in data.json; while it
					// is on, this row is the way back to PicGo Cloud.
					{
						name: t('settings.stagingActive'),
						desc: t('settings.stagingActiveDesc'),
						visible: () => getEnvironment(session.data.environment).id === 'staging',
						render: (setting) =>
							void setting.addButton((button) =>
								button
									.setButtonText(t('settings.useProduction'))
									.onClick(() => void session.attempt('switch environment failed', () => session.setEnvironment('production'))),
							),
					},
					{
						name: t('settings.clearUploadCache'),
						render: (setting) =>
							void setting
								.setDesc(docsDescription(t('settings.clearUploadCacheDesc'), 'pages', 'PicGo Pages'))
								.addButton((button) =>
									button
										.setButtonText(t('settings.clearUploadCacheButton'))
										.onClick(() => void session.attempt('clear upload cache failed', () => session.clearUploadCache())),
								),
					},
				],
			},
		];
	}

	private cloudDescription(): DocumentFragment {
		const describe = (key: MessageKey) => docsDescription(t(key), 'pages', 'PicGo Pages');
		switch (uploadMode(this.session)) {
			case 'core':
				return describe('settings.cloudForPages');
			case 'app':
				return describe(remoteMode(this.session) ? 'settings.cloudForPagesRemote' : 'settings.cloudForPagesApp');
			default:
				return describe('settings.cloudForAll');
		}
	}

	private accountRow(account: Setting): void {
		const session = this.session;
		if (session.isSignedIn()) {
			account
				.setDesc(t('settings.signedIn'))
				.addButton((button) => button.setButtonText(t('settings.manageDevices')).onClick(() => openExternal(`${session.portalOrigin}/profile`)))
				.addButton((button) =>
					button.setButtonText(t('settings.signOut')).onClick(() => void session.attempt('sign out failed', () => session.signOut())),
				);
			return;
		}
		const resumable = session.hasResumableManualLogin();
		account.setDesc(t(resumable ? 'settings.signedOutResumable' : 'settings.signedOut'));
		const start = (mode: 'app' | 'manual') => void session.attempt('sign-in start failed', () => session.startLogin(mode));
		if (resumable) {
			// The code of the sign-in that is already waiting; a new login would replace its verifier.
			account
				.addButton((button) => button.setButtonText(t('login.enterCode')).setCta().onClick(() => session.resumeManualLogin()))
				.addButton((button) => button.setButtonText(t('login.startAgain')).onClick(() => start('manual')));
		} else {
			account
				.addButton((button) => button.setButtonText(t('settings.signIn')).setCta().onClick(() => start('app')))
				.addButton((button) => button.setButtonText(t('settings.signInManual')).onClick(() => start('manual')));
		}
	}
}

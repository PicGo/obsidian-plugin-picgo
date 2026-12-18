import { Platform, PluginSettingTab, Setting, type App, type Plugin } from 'obsidian';
import { defaultDeviceName } from './device';
import { imageSettings } from './obsidian/image-settings';
import { getEnvironment } from './env';
import { t } from './i18n';
import { docsDescription, openExternal } from './obsidian/notices';
import type { Session } from './obsidian/session';
import { otherModesAvailable, remoteMode, uploadMode } from './obsidian/providers';
import { appSettings, coreSettingsUi } from './obsidian/upload-settings';
import { LS_UPLOAD_MODE, uploadModeOf, uploadModes } from './upload-mode';

export class PicGoSettingTab extends PluginSettingTab {
	private stopListening: (() => void) | null = null;

	constructor(
		app: App,
		plugin: Plugin,
		private readonly session: Session,
	) {
		super(app, plugin);
	}

	display(): void {
		// Subscribe once per time the tab is shown; the callback re-renders, so it must not subscribe again.
		this.stopListening ??= this.session.onAuthChange(() => this.display());

		const { containerEl } = this;
		containerEl.empty();
		const mode = uploadMode(this.session);

		if (otherModesAvailable(this.session)) {
			new Setting(containerEl).setName(t('settings.uploadMode')).addDropdown((dropdown) => {
				for (const option of uploadModes(Platform.isDesktop)) {
					dropdown.addOption(option, t(option === 'app' && !Platform.isDesktop ? 'mode.appMobile' : `mode.${option}`));
				}
				dropdown.setValue(mode).onChange((value) => {
					// Only this choice changes the mode; signing in or out never does.
					this.app.saveLocalStorage(LS_UPLOAD_MODE, uploadModeOf(value, Platform.isDesktop));
					this.display();
				});
			});
			if (mode === 'app') appSettings(containerEl, this.session, () => this.display());
			if (mode === 'core') coreSettingsUi(containerEl, this.session);
		}

		const cloud = new Setting(containerEl).setName(t('settings.cloudHeading')).setHeading();
		const cloudDesc =
			mode === 'core'
				? 'settings.cloudForPages'
				: mode === 'app'
					? remoteMode(this.session)
						? 'settings.cloudForPagesRemote'
						: 'settings.cloudForPagesApp'
					: 'settings.cloudForAll';
		cloud.setDesc(docsDescription(t(cloudDesc), 'pages', 'PicGo Pages'));
		this.accountSettings(containerEl);

		imageSettings(containerEl, this.app);

		new Setting(containerEl).setName(t('settings.advanced')).setHeading();
		// No environment choice for users. Developers set `"environment": "staging"` in data.json; while it is on,
		// this row is the way back to PicGo Cloud.
		if (getEnvironment(this.session.data.environment).id === 'staging') {
			new Setting(containerEl)
				.setName(t('settings.stagingActive'))
				.setDesc(t('settings.stagingActiveDesc'))
				.addButton((button) =>
					button
						.setButtonText(t('settings.useProduction'))
						.onClick(() => void this.session.attempt('switch environment failed', () => this.session.setEnvironment('production'))),
				);
		}

		new Setting(containerEl)
			.setName(t('settings.clearUploadCache'))
			.setDesc(docsDescription(t('settings.clearUploadCacheDesc'), 'pages', 'PicGo Pages'))
			.addButton((button) =>
				button
					.setButtonText(t('settings.clearUploadCacheButton'))
					.onClick(() => void this.session.attempt('clear upload cache failed', () => this.session.clearUploadCache())),
			);
	}

	private accountSettings(containerEl: HTMLElement): void {
		const account = new Setting(containerEl).setName(t('settings.account'));
		if (this.session.isSignedIn()) {
			account
				.setDesc(t('settings.signedIn'))
				.addButton((button) =>
					button.setButtonText(t('settings.manageDevices')).onClick(() => openExternal(`${this.session.portalOrigin}/profile`)),
				)
				.addButton((button) =>
					button.setButtonText(t('settings.signOut')).onClick(() => void this.session.attempt('sign out failed', () => this.session.signOut())),
				);
		} else {
			const resumable = this.session.hasResumableManualLogin();
			account.setDesc(t(resumable ? 'settings.signedOutResumable' : 'settings.signedOut'));
			const start = (mode: 'app' | 'manual') => void this.session.attempt('sign-in start failed', () => this.session.startLogin(mode));
			if (resumable) {
				// The code of the sign-in that is already waiting; a new login would replace its verifier.
				account
					.addButton((button) =>
						button
							.setButtonText(t('login.enterCode'))
							.setCta()
							.onClick(() => this.session.resumeManualLogin()),
					)
					.addButton((button) => button.setButtonText(t('login.startAgain')).onClick(() => start('manual')));
			} else {
				account
					.addButton((button) => button.setButtonText(t('settings.signIn')).setCta().onClick(() => start('app')))
					.addButton((button) => button.setButtonText(t('settings.signInManual')).onClick(() => start('manual')));
			}
		}

		new Setting(containerEl)
			.setName(t('settings.deviceName'))
			.setDesc(t('settings.deviceNameDesc'))
			.addText((text) =>
				text
					.setPlaceholder(defaultDeviceName(Platform))
					.setValue(this.session.deviceName())
					.onChange((value) => this.session.setDeviceName(value)),
			);
	}

	hide(): void {
		this.stopListening?.();
		this.stopListening = null;
	}
}

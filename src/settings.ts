import { Platform, PluginSettingTab, Setting, type App, type Plugin } from 'obsidian';
import { defaultDeviceName } from './device';
import { imageSettings } from './obsidian/image-settings';
import { getEnvironment } from './env';
import { t } from './i18n';
import { openExternal } from './obsidian/notices';
import type { Session } from './obsidian/session';
import { connectionSettings } from './obsidian/providers';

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
		connectionSettings(containerEl, this.session);
		imageSettings(containerEl, this.app);

		new Setting(containerEl)
			.setName(t('settings.environment'))
			.setDesc(t('settings.environmentDesc'))
			.addDropdown((dropdown) =>
				dropdown
					.addOption('production', t('settings.environmentProduction'))
					.addOption('staging', t('settings.environmentStaging'))
					.setValue(getEnvironment(this.session.data.environment).id)
					.onChange((value) =>
						this.session.attempt('switch environment failed', () => this.session.setEnvironment(getEnvironment(value).id)),
					),
			);

		new Setting(containerEl)
			.setName(t('settings.deviceName'))
			.setDesc(t('settings.deviceNameDesc'))
			.addText((text) =>
				text
					.setPlaceholder(defaultDeviceName(Platform))
					.setValue(this.session.deviceName())
					.onChange((value) => this.session.setDeviceName(value)),
			);

		new Setting(containerEl)
			.setName(t('settings.clearUploadCache'))
			.setDesc(t('settings.clearUploadCacheDesc'))
			.addButton((button) =>
				button
					.setButtonText(t('settings.clearUploadCache'))
					.onClick(() => void this.session.attempt('clear upload cache failed', () => this.session.clearUploadCache())),
			);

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
	}

	hide(): void {
		this.stopListening?.();
		this.stopListening = null;
	}
}

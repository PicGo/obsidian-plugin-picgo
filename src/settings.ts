import { Platform, PluginSettingTab, Setting, type App, type Plugin } from 'obsidian';
import { defaultDeviceName } from './device';
import { getEnvironment } from './env';
import { t } from './i18n';
import { openExternal } from './obsidian/notices';
import type { Session } from './obsidian/session';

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

		new Setting(containerEl)
			.setName(t('settings.environment'))
			.setDesc(t('settings.environmentDesc'))
			.addDropdown((dropdown) =>
				dropdown
					.addOption('production', t('settings.environmentProduction'))
					.addOption('staging', t('settings.environmentStaging'))
					.setValue(getEnvironment(this.session.data.environment).id)
					.onChange(async (value) => {
						await this.session.setEnvironment(getEnvironment(value).id);
					}),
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

		const account = new Setting(containerEl).setName(t('settings.account'));
		if (this.session.isSignedIn()) {
			account
				.setDesc(t('settings.signedIn'))
				.addButton((button) =>
					button.setButtonText(t('settings.manageDevices')).onClick(() => openExternal(`${this.session.portalOrigin}/profile`)),
				)
				.addButton((button) =>
					button.setButtonText(t('settings.signOut')).onClick(() => void this.session.signOut()),
				);
		} else {
			account
				.setDesc(t('settings.signedOut'))
				.addButton((button) =>
					button
						.setButtonText(t('settings.signIn'))
						.setCta()
						.onClick(() => void this.session.startLogin('app')),
				)
				.addButton((button) =>
					button.setButtonText(t('settings.signInManual')).onClick(() => void this.session.startLogin('manual')),
				);
		}
	}

	hide(): void {
		this.stopListening?.();
		this.stopListening = null;
	}
}

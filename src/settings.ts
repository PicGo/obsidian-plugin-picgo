import { App, PluginSettingTab, Setting } from 'obsidian';
import type PicGoPlugin from './main';
import { getEnvironment, type EnvironmentId } from './env';
import { t } from './i18n';

export interface PicGoSettings {
	environment: EnvironmentId;
}

export const DEFAULT_SETTINGS: PicGoSettings = {
	environment: 'production',
};

export class PicGoSettingTab extends PluginSettingTab {
	plugin: PicGoPlugin;

	constructor(app: App, plugin: PicGoPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName(t('settings.environment'))
			.setDesc(t('settings.environmentDesc'))
			.addDropdown((dropdown) =>
				dropdown
					.addOption('production', t('settings.environmentProduction'))
					.addOption('staging', t('settings.environmentStaging'))
					.setValue(getEnvironment(this.plugin.settings.environment).id)
					.onChange(async (value) => {
						this.plugin.settings.environment = getEnvironment(value).id;
						await this.plugin.saveSettings();
					}),
			);
	}
}

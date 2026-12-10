import { App, PluginSettingTab, Setting } from 'obsidian';
import type PicGoPlugin from './main';
import { DEFAULT_HUB_ORIGIN, normalizeHubOrigin } from './hub-origin';

export interface PicGoSettings {
	/** PicGo Cloud origin. Only changed for staging or self-hosted testing. */
	hubOrigin: string;
}

export const DEFAULT_SETTINGS: PicGoSettings = {
	hubOrigin: DEFAULT_HUB_ORIGIN,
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
			.setName('Server')
			.setDesc('PicGo Cloud address. Leave as is unless you test against another environment.')
			.addText((text) =>
				text
					.setPlaceholder(DEFAULT_HUB_ORIGIN)
					.setValue(this.plugin.settings.hubOrigin)
					.onChange(async (value) => {
						this.plugin.settings.hubOrigin =
							normalizeHubOrigin(value) ?? DEFAULT_HUB_ORIGIN;
						await this.plugin.saveSettings();
					}),
			);
	}
}

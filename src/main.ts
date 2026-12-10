import { Plugin } from 'obsidian';
import { DEFAULT_SETTINGS, PicGoSettings, PicGoSettingTab } from './settings';

export default class PicGoPlugin extends Plugin {
	settings!: PicGoSettings;

	async onload() {
		await this.loadSettings();
		this.addSettingTab(new PicGoSettingTab(this.app, this));
	}

	async loadSettings() {
		this.settings = Object.assign(
			{},
			DEFAULT_SETTINGS,
			(await this.loadData()) as Partial<PicGoSettings>,
		);
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}
}

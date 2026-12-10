import { getLanguage, Plugin } from 'obsidian';
import { AUTH_ACTION } from './constants';
import { setLocale } from './i18n';
import { registerCommands } from './obsidian/commands';
import { Session } from './obsidian/session';
import { normalizePluginData } from './publish/state';
import { PicGoSettingTab } from './settings';

export default class PicGoPlugin extends Plugin {
	async onload() {
		setLocale(getLanguage());

		const session = new Session(this, normalizePluginData(await this.loadData()));
		this.addSettingTab(new PicGoSettingTab(this.app, this, session));
		this.registerObsidianProtocolHandler(AUTH_ACTION, (params) => {
			void session.attempt('sign-in callback failed', () => session.handleAuthCallback(params));
		});
		registerCommands(this, session);
	}
}

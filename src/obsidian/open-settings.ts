import type { App } from 'obsidian';

/** The settings dialog of Obsidian. It is not part of the published typings, so it is checked at run time. */
interface SettingsDialog {
	open(): void;
	openTabById(id: string): void;
}

function findSettingsDialog(app: App): SettingsDialog | null {
	const candidate: unknown = Reflect.get(app, 'setting');
	if (typeof candidate !== 'object' || candidate === null) return null;
	if (typeof Reflect.get(candidate, 'open') !== 'function') return null;
	if (typeof Reflect.get(candidate, 'openTabById') !== 'function') return null;
	// SAFETY: both methods were just checked to be functions; the call sites pass only a string id.
	return candidate as SettingsDialog;
}

/** Opens the settings tab of a plugin. Does nothing when Obsidian does not offer the (undocumented) dialog. */
export function openPluginSettings(app: App, pluginId: string): void {
	const dialog = findSettingsDialog(app);
	if (!dialog) return;
	dialog.open();
	dialog.openTabById(pluginId);
}

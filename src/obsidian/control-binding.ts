/**
 * Reads and stores the value of one declarative settings control (Obsidian 1.13+, `getSettingDefinitions()`).
 * Settings live in device storage, not in `data.json`, so the tab binds each control key to one of these.
 * `set` ignores a value it cannot store and returns true when the tab's definitions must be rebuilt.
 */
export interface ControlBinding {
	get(): unknown;
	set(value: unknown): boolean;
}

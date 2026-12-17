/** The only part of Electron this plugin uses; Obsidian desktop provides the module at runtime. */
declare module 'electron' {
	export const shell: { openExternal(url: string): Promise<void> };
}

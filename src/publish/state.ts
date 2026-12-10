import type { EnvironmentId } from '../env';

/** What the plugin keeps in `data.json`. Never holds tokens. */
export interface PluginData {
	environment: EnvironmentId;
	/** `${vaultPath}\n${sha256}` → publicId of the private file already uploaded for that content. */
	assetCache: Record<string, string>;
	/** Versions this device last saw per page; used to notice edits made elsewhere. */
	pages: Record<string, { draftVersion: number; publicationVersion: number }>;
}

export const DEFAULT_DATA: PluginData = {
	environment: 'production',
	assetCache: {},
	pages: {},
};

export function assetCacheKey(vaultPath: string, sha256: string): string {
	return `${vaultPath}\n${sha256}`;
}

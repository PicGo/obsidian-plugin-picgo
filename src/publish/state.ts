import { getEnvironment, type EnvironmentId } from '../env';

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

function entriesOf(value: unknown): [string, unknown][] {
	return typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.entries(value) : [];
}

function isVersion(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Builds the plugin data from whatever `loadData()` returned. Always returns fresh objects (never
 * `DEFAULT_DATA`'s, which the publish flow would mutate) and drops unknown keys and malformed entries.
 */
export function normalizePluginData(raw: unknown): PluginData {
	const record = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
	const assetCache: Record<string, string> = Object.fromEntries(
		entriesOf(record.assetCache).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
	);
	const pages: PluginData['pages'] = Object.fromEntries(
		entriesOf(record.pages).flatMap(([id, value]) => {
			const page = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
			if (!page || !isVersion(page.draftVersion) || !isVersion(page.publicationVersion)) return [];
			return [[id, { draftVersion: page.draftVersion, publicationVersion: page.publicationVersion }]];
		}),
	);
	return { environment: getEnvironment(record.environment).id, assetCache, pages };
}

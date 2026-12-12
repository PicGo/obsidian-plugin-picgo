import { getEnvironment, type EnvironmentId } from '../env';

/** What the plugin keeps in `data.json`. Never holds tokens. */
export interface PluginData {
	environment: EnvironmentId;
	/** `${vaultPath}\n${sha256}` → HTTPS URL of the file already uploaded for that content. */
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

export function clearUploadCache(data: PluginData): void {
	data.assetCache = {};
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
		entriesOf(record.assetCache).filter((entry): entry is [string, string] =>
			typeof entry[1] === 'string' && entry[1].startsWith('https://'),
		),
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

export interface EnvironmentSwitchOps {
	/** Stops logins and sign-outs that are still in flight from touching the new session. */
	invalidateSession(): void;
	clearToken(): void;
	clearPendingLogin(): void;
	save(): Promise<void>;
}

/**
 * Pages and uploaded files of one server mean nothing on the other, so they go with the token. The token is
 * dropped first; if persisting fails the in-memory data goes back to the previous environment and the error
 * is rethrown.
 */
export async function switchEnvironment(data: PluginData, id: EnvironmentId, ops: EnvironmentSwitchOps): Promise<void> {
	const previous = { environment: data.environment, assetCache: data.assetCache, pages: data.pages };
	ops.invalidateSession();
	ops.clearToken();
	try {
		ops.clearPendingLogin();
		data.environment = getEnvironment(id).id;
		data.assetCache = {};
		data.pages = {};
		await ops.save();
	} catch (error) {
		data.environment = previous.environment;
		data.assetCache = previous.assetCache;
		data.pages = previous.pages;
		throw error;
	}
}

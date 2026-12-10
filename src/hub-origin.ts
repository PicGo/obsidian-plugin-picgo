export const DEFAULT_HUB_ORIGIN = 'https://cloud.picgo.app';

/**
 * Returns the https origin of a PicGo Cloud address, or null when the value
 * is not an https URL. Paths, queries and fragments are dropped.
 */
export function normalizeHubOrigin(value: string): string | null {
	let url: URL;
	try {
		url = new URL(value.trim());
	} catch {
		return null;
	}
	if (url.protocol !== 'https:' || url.username || url.password) return null;
	return url.origin;
}

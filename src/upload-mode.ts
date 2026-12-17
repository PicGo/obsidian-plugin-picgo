/** Where images go. Pages always end up on PicGo Cloud; see `selectRoutes`. */
export type UploadMode = 'cloud' | 'app' | 'core';

export const UPLOAD_MODES: readonly UploadMode[] = ['cloud', 'app', 'core'];

// Device local storage keys. The PicGo app and PicGo-Core only exist on some devices, so none of this syncs.
export const LS_UPLOAD_MODE = 'picgo-upload-mode';
export const LS_UPLOAD_ROUTE = 'picgo-upload-route';
/** Before upload routes, only the port was stored. Read once to build the route, removed when a route is saved. */
export const LS_LEGACY_PORT = 'picgo-server-port';
export const LS_CORE_COMMAND = 'picgo-core-command';
export const LS_CORE_CONFIG = 'picgo-core-config';

export const DEFAULT_PORT = 36677;
export const DEFAULT_UPLOAD_PATH = '/upload';
export const DEFAULT_UPLOAD_ROUTE = `http://127.0.0.1:${DEFAULT_PORT}${DEFAULT_UPLOAD_PATH}`;
export const DEFAULT_CORE_COMMAND = 'picgo';

export interface UploadRoute {
	port: number;
	/** `http://127.0.0.1:<port>`: heartbeat and `/page/*` live here. */
	origin: string;
	/** Path and query of the upload request, e.g. `/upload?uploader=github`. */
	path: string;
	href: string;
}

/**
 * Reads the PicGo server upload route. Only the loopback address is accepted, because the server secret may
 * only ever reach this computer. A bare port is accepted for convenience; `localhost` becomes `127.0.0.1`.
 */
export function parseUploadRoute(raw: unknown): UploadRoute | null {
	if (typeof raw === 'number') raw = String(raw);
	if (typeof raw !== 'string') return null;
	let value = raw.trim();
	if (/^\d+$/.test(value)) value = `http://127.0.0.1:${value}${DEFAULT_UPLOAD_PATH}`;
	else if (!/^[a-z][\w+.-]*:\/\//i.test(value)) value = `http://${value}`;
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return null;
	}
	if (url.protocol !== 'http:' || url.username || url.password || url.hash) return null;
	if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return null;
	const port = url.port ? Number(url.port) : 80;
	if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
	const pathname = url.pathname === '/' ? DEFAULT_UPLOAD_PATH : url.pathname;
	const origin = `http://127.0.0.1:${port}`;
	const path = pathname + url.search;
	return { port, origin, path, href: origin + path };
}

/** The stored route, else one built from the port that older versions stored, else the default. */
export function storedUploadRoute(load: (key: string) => unknown): UploadRoute {
	const saved = parseUploadRoute(load(LS_UPLOAD_ROUTE));
	if (saved) return saved;
	const port = load(LS_LEGACY_PORT);
	if (typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65535) {
		return parseUploadRoute(port)!;
	}
	return parseUploadRoute(DEFAULT_UPLOAD_ROUTE)!;
}

/**
 * The upload mode of this device. Without the PicGo app and PicGo-Core (mobile, staging) only Cloud is left.
 * Desktops that never chose keep the earlier behaviour, which sent images to the PicGo app first.
 */
export function uploadModeOf(stored: unknown, desktop: boolean): UploadMode {
	if (!desktop) return 'cloud';
	return stored === 'cloud' || stored === 'app' || stored === 'core' ? stored : 'app';
}

export interface CoreSettings {
	command: string;
	/** Empty: PicGo-Core's default configuration file. */
	config: string;
}

export function storedCoreSettings(load: (key: string) => unknown): CoreSettings {
	const command = load(LS_CORE_COMMAND);
	const config = load(LS_CORE_CONFIG);
	return {
		command: typeof command === 'string' && command.trim() ? command.trim() : DEFAULT_CORE_COMMAND,
		config: typeof config === 'string' ? config.trim() : '',
	};
}

/**
 * Upload cache prefix of a host, so a vault file uploaded to one image host is never reused for another.
 * The default route keeps the prefix of older versions, so their cache stays valid.
 */
export function cachePrefixOf(mode: UploadMode, route: UploadRoute, core: CoreSettings): string {
	if (mode === 'app') return route.path === DEFAULT_UPLOAD_PATH ? `local:${route.port}\n` : `local:${route.href}\n`;
	if (mode === 'core') return `core:${core.config}\n`;
	return '';
}

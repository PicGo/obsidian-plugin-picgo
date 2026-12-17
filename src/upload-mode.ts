/** Where images go. Pages always end up on PicGo Cloud; see `selectRoutes`. */
export type UploadMode = 'cloud' | 'app' | 'core';

// Device local storage keys. The PicGo app and PicGo-Core only exist on some devices, so none of this syncs.
export const LS_UPLOAD_MODE = 'picgo-upload-mode';
export const LS_UPLOAD_ROUTE = 'picgo-upload-route';
/** Before upload routes, only the port was stored. Read once to build the route, removed when a route is saved. */
export const LS_LEGACY_PORT = 'picgo-server-port';
export const LS_CORE_COMMAND = 'picgo-core-command';
/** True when the PicGo app runs on another computer; always the case on mobile. */
export const LS_REMOTE = 'picgo-upload-remote';
export const LS_REMOTE_ROUTE = 'picgo-remote-route';
export const LS_CORE_CONFIG = 'picgo-core-config';

export const DEFAULT_PORT = 36677;
export const DEFAULT_UPLOAD_PATH = '/upload';
export const DEFAULT_UPLOAD_ROUTE = `http://127.0.0.1:${DEFAULT_PORT}${DEFAULT_UPLOAD_PATH}`;
export const DEFAULT_CORE_COMMAND = 'picgo';

export interface UploadRoute {
	port: number;
	/** `http://127.0.0.1:<port>`: heartbeat and `/page/*` live here. Remote routes never use them. */
	origin: string;
	/** A PicGo server on another computer: uploads only, no probes and no pages. */
	remote: boolean;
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
	return { port, origin, path, href: origin + path, remote: false };
}

/**
 * Reads the upload route of a PicGo server on another computer (remote server mode): any `http://` or `https://`
 * address without credentials or fragment. Loopback addresses are refused here, they belong to the local mode.
 */
export function parseRemoteRoute(raw: unknown): UploadRoute | null {
	if (typeof raw !== 'string') return null;
	let value = raw.trim();
	if (!value) return null;
	if (!/^[a-z][\w+.-]*:\/\//i.test(value)) value = `http://${value}`;
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return null;
	}
	if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password || url.hash) return null;
	if (isLoopback(url.hostname)) return null;
	const port = url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80;
	const pathname = url.pathname === '/' ? DEFAULT_UPLOAD_PATH : url.pathname;
	const path = pathname + url.search;
	return { port, origin: url.origin, path, href: url.origin + path, remote: true };
}

export function isLoopback(hostname: string): boolean {
	const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
	return host === 'localhost' || host.endsWith('.localhost') || host === '::1' || /^127\./.test(host) || host === '0.0.0.0';
}

/** Secrets and images to a remote `http://` server travel unencrypted. */
export function insecureRemote(route: UploadRoute): boolean {
	return route.remote && route.href.startsWith('http://');
}

export function storedRemoteRoute(load: (key: string) => unknown): UploadRoute | null {
	return parseRemoteRoute(load(LS_REMOTE_ROUTE));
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
 * The upload mode of this device; PicGo Cloud unless the user chose otherwise. PicGo-Core needs desktop Obsidian;
 * the PicGo app works on mobile too, through remote server mode.
 */
export function uploadModeOf(stored: unknown, desktop: boolean): UploadMode {
	if (stored === 'app' || (stored === 'core' && desktop)) return stored;
	return 'cloud';
}

/** Upload modes offered on this device. */
export function uploadModes(desktop: boolean): UploadMode[] {
	return desktop ? ['cloud', 'app', 'core'] : ['cloud', 'app'];
}

/**
 * The mode to save for a desktop that never chose one. Earlier versions always tried the PicGo app first and had no
 * mode setting. A port or server secret saved by them shows that this device was set up for the PicGo app on purpose,
 * so it stays there; every other device, new or old, starts with PicGo Cloud. Signing in never changes the mode.
 */
export function initialUploadMode(load: (key: string) => unknown, hasLocalSecret: boolean): UploadMode {
	const port = load(LS_LEGACY_PORT);
	const customPort = typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65535;
	return customPort || hasLocalSecret ? 'app' : 'cloud';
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
	if (mode === 'app' && route.remote) return `remote:${route.href}\n`;
	if (mode === 'app') return route.path === DEFAULT_UPLOAD_PATH ? `local:${route.port}\n` : `local:${route.href}\n`;
	if (mode === 'core') return `core:${core.config}\n`;
	return '';
}

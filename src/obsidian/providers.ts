import { Platform } from 'obsidian';
import { desktopTransport, remoteDesktopTransport } from '../api/desktop';
import { CoreError, CoreUploader } from '../api/core';
import { coreRunner, coreTempWriter, type NodeModules } from '../api/core-desktop';
import { LocalServer, selectRoutes, type Routes, type UploadFile } from '../api/local';
import { uploadPublicFile } from '../api/uploads';
import { obsidianTransport } from '../api/transport-obsidian';
import { t } from '../i18n';
import { PublishError } from '../publish/flow';
import {
	cachePrefixOf,
	DEFAULT_PORT,
	initialUploadMode,
	LS_LEGACY_PORT,
	LS_REMOTE,
	LS_UPLOAD_MODE,
	storedCoreSettings,
	storedRemoteRoute,
	storedUploadRoute,
	uploadModeOf,
	type UploadMode,
	type UploadRoute,
} from '../upload-mode';
import type { Session } from './session';

export const secretId = (port: number) => `picgo-server-${port}`;
/** The secret of the remote server, kept apart from the local ones so it is never sent to this computer's server. */
export const REMOTE_SECRET_ID = 'picgo-remote-server';

/** Only the production environment can use anything but this plugin's own account. */
export function otherModesAvailable(session: Session): boolean {
	return session.env.id === 'production';
}

export function uploadMode(session: Session): UploadMode {
	if (!otherModesAvailable(session)) return 'cloud';
	return uploadModeOf(session.app.loadLocalStorage(LS_UPLOAD_MODE), Platform.isDesktop);
}

/** Saves the starting mode of a desktop that never chose one, once, so later sign-ins or settings never change it. */
export function settleUploadMode(session: Session): void {
	const { app } = session;
	if (!Platform.isDesktop || app.loadLocalStorage(LS_UPLOAD_MODE) !== null) return;
	const load = (key: string): unknown => app.loadLocalStorage(key);
	const port: unknown = load(LS_LEGACY_PORT);
	let secret: string | null = null;
	try {
		secret = app.secretStorage.getSecret(secretId(typeof port === 'number' ? port : DEFAULT_PORT));
	} catch {
		// Secret storage unavailable: nothing was saved there by an earlier version either.
	}
	app.saveLocalStorage(LS_UPLOAD_MODE, initialUploadMode(load, !!secret));
}

/** Mobile can only reach a PicGo server on another computer. */
export function remoteMode(session: Session): boolean {
	return !Platform.isDesktop || session.app.loadLocalStorage(LS_REMOTE) === true;
}

/** The route of the current PicGo app setting; null when remote server mode has no address yet. */
export function uploadRoute(session: Session): UploadRoute | null {
	const load = (key: string): unknown => session.app.loadLocalStorage(key);
	return remoteMode(session) ? storedRemoteRoute(load) : storedUploadRoute(load);
}

export function localRoute(session: Session): UploadRoute {
	return storedUploadRoute((key) => session.app.loadLocalStorage(key));
}

export function coreSettings(session: Session) {
	return storedCoreSettings((key) => session.app.loadLocalStorage(key));
}

export async function localServer(session: Session): Promise<LocalServer | null> {
	if (!otherModesAvailable(session)) return null;
	const route = uploadRoute(session);
	if (!route) return null;
	if (route.remote) {
		const secret = session.app.secretStorage.getSecret(REMOTE_SECRET_ID) ?? '';
		if (Platform.isDesktop) {
			return new LocalServer(route, secret, remoteDesktopTransport(await import('http'), await import('https')));
		}
		return new LocalServer(route, secret, obsidianTransport);
	}
	if (Platform.isDesktop) {
		const secret = session.app.secretStorage.getSecret(secretId(route.port)) ?? '';
		return new LocalServer(route, secret, desktopTransport(await import('http')));
	}
	return null;
}

export async function coreUploader(session: Session): Promise<CoreUploader> {
	if (Platform.isDesktop) {
		const modules: NodeModules = {
			childProcess: await import('child_process'),
			fs: await import('fs/promises'),
			os: await import('os'),
			path: await import('path'),
		};
		return new CoreUploader(coreSettings(session), coreRunner(modules), coreTempWriter(modules));
	}
	throw new Error('PicGo-Core needs desktop Obsidian');
}

export function routeLabel(routes: Routes): string {
	return t('route.status', {
		upload: t(`route.${routes.upload ?? 'none'}`),
		pages: t(`route.${routes.pages ?? 'none'}`),
	});
}

export function unavailable(routes: Routes): string {
	return routes.reason ? t(`route.${routes.reason}`) : t('route.required');
}

export async function providers(session: Session, pageId?: string | null) {
	const guard = session.operationGuard();
	const client = session.client();
	const mode = uploadMode(session);
	const server = mode === 'app' ? await localServer(session) : null;
	const routes = await selectRoutes(mode, server, session.isSignedIn(), pageId);
	guard();
	const core = routes.upload === 'core' ? await coreUploader(session) : null;
	const route = server?.route ?? localRoute(session);
	const prefix = cachePrefixOf(mode, route, coreSettings(session));
	return {
		client,
		server,
		routes,
		guard,
		cachePrefix: routes.upload === 'local' || routes.upload === 'remote' || routes.upload === 'core' ? prefix : '',
		async upload(file: UploadFile) {
			guard();
			if (!routes.upload) throw new PublishError('route.required');
			if (routes.upload === 'cloud') return uploadPublicFile(client, obsidianTransport, file);
			if (core) {
				try {
					return await core.upload(file);
				} catch (error) {
					throw new PublishError('route.coreFailed', { reason: error instanceof CoreError ? error.reason : t('route.coreMissing') });
				}
			}
			try {
				return await server!.upload(file);
			} catch {
				throw new PublishError('route.failed');
			}
		},
	};
}

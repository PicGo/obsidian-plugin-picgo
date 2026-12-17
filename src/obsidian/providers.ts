import { Platform } from 'obsidian';
import { desktopTransport } from '../api/desktop';
import { CoreError, CoreUploader } from '../api/core';
import { coreRunner, coreTempWriter, type NodeModules } from '../api/core-desktop';
import { LocalServer, selectRoutes, type Routes, type UploadFile } from '../api/local';
import { uploadPublicFile } from '../api/uploads';
import { obsidianTransport } from '../api/transport-obsidian';
import { t } from '../i18n';
import { PublishError } from '../publish/flow';
import {
	cachePrefixOf,
	LS_UPLOAD_MODE,
	storedCoreSettings,
	storedUploadRoute,
	uploadModeOf,
	type UploadMode,
	type UploadRoute,
} from '../upload-mode';
import type { Session } from './session';

export const secretId = (port: number) => `picgo-server-${port}`;

/** The PicGo app and PicGo-Core only run next to a desktop Obsidian, and only against production. */
export function localModesAvailable(session: Session): boolean {
	return Platform.isDesktop && session.env.id === 'production';
}

export function uploadMode(session: Session): UploadMode {
	return uploadModeOf(session.app.loadLocalStorage(LS_UPLOAD_MODE), localModesAvailable(session));
}

export function uploadRoute(session: Session): UploadRoute {
	return storedUploadRoute((key) => session.app.loadLocalStorage(key));
}

export function coreSettings(session: Session) {
	return storedCoreSettings((key) => session.app.loadLocalStorage(key));
}

export async function localServer(session: Session): Promise<LocalServer | null> {
	if (Platform.isDesktop && session.env.id === 'production') {
		const route = uploadRoute(session);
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
	const prefix = cachePrefixOf(mode, uploadRoute(session), coreSettings(session));
	return {
		client,
		server,
		routes,
		guard,
		cachePrefix: routes.upload === 'local' || routes.upload === 'core' ? prefix : '',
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

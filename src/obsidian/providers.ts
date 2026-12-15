import { Platform, Setting } from 'obsidian';
import { desktopTransport } from '../api/desktop';
import { LocalServer, selectRoutes, type Routes, type UploadFile } from '../api/local';
import { uploadPublicFile } from '../api/uploads';
import { obsidianTransport } from '../api/transport-obsidian';
import { t } from '../i18n';
import { PublishError } from '../publish/flow';
import { showNotice } from './notices';
import type { Session } from './session';

const PORT = 'picgo-server-port';
const secretId = (port: number) => `picgo-server-${port}`;
function portOf(session: Session): number {
	const port: unknown = session.app.loadLocalStorage(PORT);
	return typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65535 ? port : 36677;
}

async function localServer(session: Session) {
	if (Platform.isDesktop && session.env.id === 'production') {
		const port = portOf(session);
		const secret = session.app.secretStorage.getSecret(secretId(port)) ?? '';
		return new LocalServer(port, secret, desktopTransport(await import('http')));
	}
	return null;
}

export function routeLabel(routes: Routes): string {
	return t('route.status', {
		upload: t(`route.${routes.upload ?? 'none'}`),
		pages: t(`route.${routes.pages ?? 'none'}`),
	});
}

export function unavailable(routes: Routes): string {
	const reason = routes.reason;
	return reason && reason !== 'offline' ? t(`route.${reason}`) : t('route.required');
}

export async function providers(session: Session, pageId?: string | null) {
	const guard = session.operationGuard();
	const client = session.client();
	const server = await localServer(session);
	const routes = await selectRoutes(server, session.isSignedIn(), pageId);
	guard();
	const localUpload = routes.upload === 'local' ? server : null;
	return {
		client,
		server,
		routes,
		guard,
		cachePrefix: localUpload ? `local:${localUpload.port}\n` : '',
		async upload(file: UploadFile) {
			guard();
			if (!routes.upload) throw new PublishError('route.required');
			if (!localUpload) return uploadPublicFile(client, obsidianTransport, file);
			try {
				return await localUpload.upload(file);
			} catch {
				throw new PublishError('route.failed');
			}
		},
	};
}

export function connectionSettings(el: HTMLElement, session: Session): void {
	if (!Platform.isDesktop || session.env.id !== 'production') return;
	new Setting(el).setName(t('route.port')).addText((text) => {
		text.inputEl.type = 'number';
		text.setValue(String(portOf(session))).onChange((raw) => {
			const port = Number(raw);
			if (Number.isInteger(port) && port > 0 && port <= 65535) session.app.saveLocalStorage(PORT, port);
		});
		text.inputEl.onblur = () => text.setValue(String(portOf(session)));
	});
	new Setting(el).setName(t('route.secretLabel')).addText((text) => {
		text.inputEl.type = 'password';
		text.inputEl.autocomplete = 'off';
		text.inputEl.onfocus = () =>
			text.setValue(session.app.secretStorage.getSecret(secretId(portOf(session))) ?? '');
		text.inputEl.onblur = () => text.setValue('');
		text.onChange((value) =>
			session.attempt('secret storage', () => {
				session.app.secretStorage.setSecret(secretId(portOf(session)), value.trim());
			}),
		);
	});
	const status = new Setting(el).setName(t('route.check'));
	status.addButton((button) =>
		button.setButtonText(t('route.check')).onClick(() =>
			session.attempt('probe', async () => {
				const { routes } = await providers(session, null);
				status.setDesc(routeLabel(routes));
				if (routes.reason && routes.reason !== 'offline') showNotice(unavailable(routes));
			}),
		),
	);
}

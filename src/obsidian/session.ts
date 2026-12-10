import { Platform, type App, type Plugin } from 'obsidian';
import { HubClient } from '../api/client';
import { HubError } from '../api/errors';
import { exchangeCode, revokeCurrentToken } from '../api/tokens';
import { obsidianTransport } from '../api/transport-obsidian';
import { LoginFlow, type CallbackResult, type LoginMode } from '../auth/login';
import { parsePendingLogin } from '../auth/pending';
import { TokenStore } from '../auth/token-store';
import { LS_DEVICE_NAME, LS_PENDING_LOGIN } from '../constants';
import { defaultDeviceName, normalizeDeviceName } from '../device';
import { getEnvironment, type Environment, type EnvironmentId } from '../env';
import { t, type MessageKey } from '../i18n';
import type { PluginData } from '../publish/state';
import { ManualCodeModal } from './login-ui';
import { openExternal, showError, showNotice } from './notices';
import { openPluginSettings } from './open-settings';

/** The token could not be stored (or read back) in secret storage. */
class TokenSaveError extends Error {}

const UNAUTHORIZED_NOTICE_MS = 8000;

const LOGIN_RESULT_MESSAGES: Record<CallbackResult, MessageKey> = {
	ok: 'login.success',
	'no-pending': 'login.noPending',
	expired: 'login.expired',
	'state-mismatch': 'login.stateMismatch',
	'missing-code': 'login.missingCode',
};

/**
 * Everything the commands and the settings tab share: plugin data, the token, the server, login and logout.
 * The token only ever lives in `app.secretStorage`; a login in progress and the device name only in this
 * device's local storage.
 */
export class Session {
	private readonly tokens: TokenStore;
	private readonly login: LoginFlow;
	private readonly listeners = new Set<() => void>();
	private unauthorizedShown = false;
	private signingOut = false;
	private busy = false;

	constructor(
		private readonly plugin: Plugin,
		readonly data: PluginData,
	) {
		const app = plugin.app;
		this.tokens = new TokenStore(app.secretStorage);
		this.login = new LoginFlow({
			loadPending: () => parsePendingLogin(app.loadLocalStorage(LS_PENDING_LOGIN)),
			savePending: (pending) => app.saveLocalStorage(LS_PENDING_LOGIN, pending),
			openUrl: openExternal,
			now: () => Date.now(),
			exchange: (code, verifier) => exchangeCode(this.client(), { code, verifier, deviceName: this.deviceName() }),
			saveToken: (token) => this.storeToken(token),
		});
	}

	get app(): App {
		return this.plugin.app;
	}

	get env(): Environment {
		return getEnvironment(this.data.environment);
	}

	get portalOrigin(): string {
		return this.env.portalOrigin;
	}

	client(): HubClient {
		return new HubClient({
			apiOrigin: this.env.apiOrigin,
			clientVersion: this.plugin.manifest.version,
			transport: obsidianTransport,
			getToken: () => this.readToken(),
			onUnauthorized: () => this.handleUnauthorized(),
		});
	}

	saveData(): Promise<void> {
		return this.plugin.saveData(this.data);
	}

	isSignedIn(): boolean {
		return this.readToken() !== null;
	}

	/** Runs `task` unless another publish or withdraw is running; the notice tells the user why nothing happened. */
	async exclusive(task: () => Promise<void>): Promise<void> {
		if (this.busy) {
			showNotice(t('publish.running'));
			return;
		}
		this.busy = true;
		try {
			await task();
		} finally {
			this.busy = false;
		}
	}

	/** Shows a failure, except an expired sign-in, which `handleUnauthorized` has already reported. */
	reportError(error: unknown): void {
		if (error instanceof HubError && error.status === 401 && this.unauthorizedShown) return;
		showError(error, this.portalOrigin);
	}

	/** Tells the user to sign in and takes them to the plugin settings when Obsidian lets us. */
	requireSignIn(): void {
		showNotice(t('login.required'));
		openPluginSettings(this.plugin.app, this.plugin.manifest.id);
	}

	onAuthChange(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	// ----- device name -----

	deviceName(): string {
		const stored: unknown = this.plugin.app.loadLocalStorage(LS_DEVICE_NAME);
		return normalizeDeviceName(typeof stored === 'string' ? stored : '', defaultDeviceName(Platform));
	}

	setDeviceName(value: string): void {
		const name = normalizeDeviceName(value, '');
		this.plugin.app.saveLocalStorage(LS_DEVICE_NAME, name === '' ? null : name);
	}

	// ----- login -----

	async startLogin(mode: LoginMode): Promise<void> {
		try {
			await this.login.start(mode, this.portalOrigin);
		} catch (error) {
			this.reportError(error);
			return;
		}
		if (mode === 'manual') {
			new ManualCodeModal(this.plugin.app, (code) => {
				void this.completeLogin(() => this.login.submitManualCode(code));
			}).open();
		}
	}

	handleAuthCallback(params: Record<string, string>): Promise<void> {
		return this.completeLogin(() => this.login.handleCallback(params));
	}

	private async completeLogin(run: () => Promise<CallbackResult>): Promise<void> {
		try {
			const result = await run();
			showNotice(t(LOGIN_RESULT_MESSAGES[result]));
			if (result === 'ok') this.notifyAuthChange();
		} catch (error) {
			if (error instanceof TokenSaveError) showNotice(t('login.saveFailed'));
			else this.reportError(error);
		}
	}

	private storeToken(token: string): void {
		try {
			this.tokens.set(token);
		} catch {
			throw new TokenSaveError();
		}
		if (this.tokens.get() !== token) throw new TokenSaveError();
	}

	// ----- logout and environment -----

	/** Revokes the token on the server (a failure does not stop the sign-out), then forgets it on this device. */
	async signOut(): Promise<void> {
		let revoked = true;
		this.signingOut = true;
		try {
			await revokeCurrentToken(this.client());
		} catch (error) {
			// A 401 means the token was already invalid, which is what we wanted.
			revoked = error instanceof HubError && error.status === 401;
		} finally {
			this.signingOut = false;
		}
		this.clearToken();
		this.notifyAuthChange();
		if (revoked) showNotice(t('logout.done'));
		else showNotice(t('logout.revokeFailed'), [{ label: t('link.signedInDevices'), url: `${this.portalOrigin}/profile` }]);
	}

	/** Pages and uploaded files of one server mean nothing on the other, so they are dropped with the token. */
	async setEnvironment(id: EnvironmentId): Promise<void> {
		if (getEnvironment(id).id === this.data.environment) return;
		this.data.environment = getEnvironment(id).id;
		this.data.assetCache = {};
		this.data.pages = {};
		this.plugin.app.saveLocalStorage(LS_PENDING_LOGIN, null);
		this.clearToken();
		try {
			await this.saveData();
		} catch (error) {
			this.reportError(error);
		}
		this.notifyAuthChange();
		showNotice(t('settings.environmentChanged'));
	}

	// ----- token -----

	private readToken(): string | null {
		try {
			return this.tokens.get();
		} catch {
			return null;
		}
	}

	private clearToken(): void {
		try {
			this.tokens.clear();
		} catch {
			// Secret storage unavailable: there is nothing stored that we could remove.
		}
	}

	private handleUnauthorized(): void {
		if (this.signingOut) return;
		this.clearToken();
		this.notifyAuthChange();
		if (this.unauthorizedShown) return;
		this.unauthorizedShown = true;
		showNotice(t('error.unauthorized'), [], UNAUTHORIZED_NOTICE_MS);
		window.setTimeout(() => {
			this.unauthorizedShown = false;
		}, UNAUTHORIZED_NOTICE_MS);
	}

	private notifyAuthChange(): void {
		for (const listener of this.listeners) listener();
	}
}

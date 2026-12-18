import { Platform, type App, type Plugin } from 'obsidian';
import { HubClient } from '../api/client';
import { HubError } from '../api/errors';
import { exchangeCode, revokeCurrentToken } from '../api/tokens';
import { obsidianTransport } from '../api/transport-obsidian';
import { SessionGeneration } from '../auth/generation';
import { LoginFlow, type CallbackResult, type LoginMode } from '../auth/login';
import { isResumableManualLogin, parsePendingLogin } from '../auth/pending';
import { signOutOnce } from '../auth/sign-out';
import { ListenerSet } from '../auth/listeners';
import { TokenStore } from '../auth/token-store';
import { LOGIN_TTL_MS, LS_DEVICE_NAME, LS_PENDING_LOGIN } from '../constants';
import { defaultDeviceName, normalizeDeviceName } from '../device';
import { getEnvironment, type Environment, type EnvironmentId } from '../env';
import { t, type MessageKey } from '../i18n';
import { BusyGuard } from '../publish/busy';
import { clearUploadCache, switchEnvironment, type PluginData } from '../publish/state';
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
	superseded: 'login.superseded',
};

/**
 * Everything the commands and the settings tab share: plugin data, the token, the server, login and logout.
 * The token only ever lives in `app.secretStorage`; a login in progress and the device name only in this
 * device's local storage.
 */
export class Session {
	private readonly tokens: TokenStore;
	private readonly login: LoginFlow;
	private readonly listeners = new ListenerSet();
	private unauthorizedShown = false;
	private signingOut = false;
	private readonly publishGuard = new BusyGuard();
	/** Bumped by sign-out, environment switch and every finished login; see `SessionGeneration`. */
	private readonly generation = new SessionGeneration();
	/** What the user was doing when a sign-in was asked for; it continues once that sign-in succeeds. */
	private afterSignIn: { run: () => Promise<void>; until: number } | null = null;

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
			generation: this.generation,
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
		const ticket = this.generation.begin();
		return new HubClient({
			apiOrigin: this.env.apiOrigin,
			clientVersion: this.plugin.manifest.version,
			transport: obsidianTransport,
			getToken: () => ticket.isCurrent() ? this.readToken() : null,
			onUnauthorized: () => { if (ticket.isCurrent()) this.handleUnauthorized(); },
		});
	}

	saveData(): Promise<void> {
		return this.plugin.saveData(this.data);
	}

	operationGuard(): () => void {
		const ticket = this.generation.begin();
		return () => { if (!ticket.isCurrent()) throw new Error('Session changed'); };
	}
	isSignedIn(): boolean {
		return this.readToken() !== null;
	}

	/** Runs `task` unless another publish or withdraw is running; the notice tells the user why nothing happened. */
	get busy(): boolean { return this.publishGuard.isBusy; }
	async exclusive(task: () => Promise<void>): Promise<void> {
		if (!(await this.publishGuard.run(task))) showNotice(t('publish.running'));
	}

	/** True (with a notice) while a publish or withdraw runs. */
	private rejectWhileBusy(): boolean {
		if (!this.publishGuard.isBusy) return false;
		showNotice(t('publish.waitForCurrent'));
		return true;
	}

	/** Shows a failure, except an expired sign-in, which `handleUnauthorized` has already reported. `context` is a fixed label for the console. */
	reportError(error: unknown, context: string): void {
		if (error instanceof HubError && error.status === 401 && this.unauthorizedShown) return;
		showError(error, this.portalOrigin, context);
	}

	/** Runs an async entry point (command, menu item, settings control) and reports whatever it throws. `context` is a fixed label. */
	async attempt(context: string, task: () => void | Promise<void>): Promise<void> {
		try {
			await task();
		} catch (error) {
			this.reportError(error, context);
		}
	}

	/** Tells the user to sign in and takes them to the plugin settings when Obsidian lets us. */
	requireSignIn(): void {
		showNotice(t('login.required'));
		openPluginSettings(this.plugin.app, this.plugin.manifest.id);
	}

	onAuthChange(listener: () => void): () => void {
		return this.listeners.subscribe(listener);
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

	/** True while an unexpired manual sign-in waits for its code (it survives an Obsidian restart). */
	hasResumableManualLogin(): boolean {
		return isResumableManualLogin(parsePendingLogin(this.plugin.app.loadLocalStorage(LS_PENDING_LOGIN)), Date.now());
	}

	/** Opens the code box against the sign-in already in progress, without starting a new one. */
	resumeManualLogin(): void {
		this.openManualCodeModal();
	}

	async startLogin(mode: LoginMode): Promise<void> {
		try {
			if (!(await this.login.start(mode, this.portalOrigin))) return;
		} catch (error) {
			this.reportError(error, 'sign-in start failed');
			return;
		}
		if (mode === 'manual') this.openManualCodeModal();
	}

	/**
	 * Starts a sign-in and runs `next` when it succeeds, so a publish that needed the account carries on by itself
	 * (it still asks for confirmation). Forgotten after the sign-in lifetime, a sign-out or an environment switch.
	 */
	async signInThen(mode: LoginMode, next: () => Promise<void>): Promise<void> {
		this.afterSignIn = { run: next, until: Date.now() + LOGIN_TTL_MS };
		await this.startLogin(mode);
	}

	private openManualCodeModal(): void {
		new ManualCodeModal(this.plugin.app, (code) => {
			void this.completeLogin(() => this.login.submitManualCode(code));
		}).open();
	}

	handleAuthCallback(params: Record<string, string>): Promise<void> {
		return this.completeLogin(() => this.login.handleCallback(params));
	}

	private async completeLogin(run: () => Promise<CallbackResult>): Promise<void> {
		try {
			const result = await run();
			showNotice(t(LOGIN_RESULT_MESSAGES[result]));
			if (result === 'ok') {
				this.notifyAuthChange();
				const next = this.afterSignIn;
				this.afterSignIn = null;
				if (next && Date.now() < next.until) void this.attempt('continue after sign-in', next.run);
			}
		} catch (error) {
			if (error instanceof TokenSaveError) showNotice(t('login.saveFailed'));
			else this.reportError(error, 'sign-in failed');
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
		if (this.rejectWhileBusy()) return;
		this.afterSignIn = null;
		this.signingOut = true;
		let outcome;
		try {
			outcome = await signOutOnce(this.generation, {
				revoke: () => revokeCurrentToken(this.client()),
				clearToken: () => this.clearToken(),
			});
		} finally {
			this.signingOut = false;
		}
		// A login or environment switch that finished meanwhile owns the stored token now.
		if (!outcome.cleared) {
			this.notifyAuthChange();
			return;
		}
		this.notifyAuthChange();
		if (outcome.revoked) showNotice(t('logout.done'));
		else showNotice(t('logout.revokeFailed'), [{ label: t('link.signedInDevices'), url: `${this.portalOrigin}/profile` }]);
	}

	/** Pages and uploaded files of one server mean nothing on the other, so they are dropped with the token. */
	async setEnvironment(id: EnvironmentId): Promise<void> {
		if (getEnvironment(id).id === this.data.environment) return;
		this.afterSignIn = null;
		if (this.rejectWhileBusy()) {
			this.notifyAuthChange();
			return;
		}
		try {
			await switchEnvironment(this.data, getEnvironment(id).id, {
				invalidateSession: () => this.generation.invalidate(),
				clearToken: () => this.clearToken(),
				clearPendingLogin: () => this.plugin.app.saveLocalStorage(LS_PENDING_LOGIN, null),
				save: () => this.saveData(),
			});
		} catch (error) {
			this.reportError(error, 'switch environment failed');
			this.notifyAuthChange();
			return;
		}
		this.notifyAuthChange();
		showNotice(t('settings.environmentChanged'));
	}

	async clearUploadCache(): Promise<void> {
		if (this.rejectWhileBusy()) return;
		clearUploadCache(this.data);
		await this.saveData();
		showNotice(t('settings.uploadCacheCleared'));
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
		this.listeners.notify();
	}
}

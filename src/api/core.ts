import { validHttps, type UploadFile } from './local';
import type { CoreSettings } from '../upload-mode';

export interface CommandResult {
	code: number | null;
	stdout: string;
	stderr: string;
}

/** Runs a command without a shell (except where Windows needs one for `.cmd` launchers). */
export type CommandRunner = (command: string, args: string[]) => Promise<CommandResult>;

/** Writes the file somewhere outside the vault and returns its absolute path and a cleanup. */
export type TempWriter = (file: UploadFile) => Promise<{ path: string; remove(): Promise<void> }>;

/** The error carries a short reason that is safe to show; it never includes the file contents. */
export class CoreError extends Error {
	constructor(readonly reason: string) {
		super(reason);
		this.name = 'CoreError';
	}
}

export function coreArgs(settings: CoreSettings, ...command: string[]): string[] {
	return [...(settings.config ? ['-c', settings.config] : []), ...command];
}

const stripColours = (text: string) =>
	// eslint-disable-next-line no-control-regex -- ANSI colour codes start with the ESC control character.
	text.replace(/\u001b\[[0-9;]*m/g, '');

function singleUrl(urls: unknown[]): string {
	if (urls.length !== 1 || !validHttps(urls[0])) throw new CoreError('Invalid upload URL');
	return urls[0];
}

/**
 * `picgo upload --format json` prints one JSON array on stdout and its logs on stderr. Plugins may still print to
 * stdout, so the last line that parses as an array wins. Versions without `--format` print the URL on the lines
 * after `[PicGo SUCCESS]`.
 */
export function parseCoreUpload(stdout: string): string {
	const lines = stripColours(stdout).split(/\r?\n/).map((line) => line.trim());
	for (const text of [...lines].reverse()) {
		if (!text.startsWith('[') || text.startsWith('[PicGo')) continue;
		let items: unknown;
		try {
			items = JSON.parse(text);
		} catch {
			continue;
		}
		if (Array.isArray(items)) return singleUrl(items.map((item) => (item as { imgUrl?: unknown } | null)?.imgUrl));
	}
	let success = -1;
	lines.forEach((line, index) => {
		if (line.startsWith('[PicGo SUCCESS]')) success = index;
	});
	if (success >= 0) {
		const after = lines.slice(success + 1);
		const end = after.findIndex((line) => line.startsWith('[PicGo'));
		return singleUrl((end < 0 ? after : after.slice(0, end)).filter(Boolean));
	}
	throw new CoreError(coreFailure({ code: 0, stdout, stderr: '' }, 'No upload result'));
}

/** The last `[PicGo ERROR]` message, else the last stderr line, cut short. */
export function coreFailure(result: CommandResult, fallback = `exit code ${String(result.code)}`): string {
	const lines = stripColours(`${result.stderr}\n${result.stdout}`)
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
	const error = lines.filter((line) => line.startsWith('[PicGo ERROR]')).pop();
	const stderr = stripColours(result.stderr).split(/\r?\n/).map((line) => line.trim()).filter(Boolean).pop();
	const reason = error?.replace(/^\[PicGo ERROR\]:?\s*(?:Error:\s*)?/, '') || stderr || fallback;
	return reason.length > 200 ? `${reason.slice(0, 200)}…` : reason;
}

export class CoreUploader {
	constructor(
		private readonly settings: CoreSettings,
		private readonly run: CommandRunner,
		private readonly writeTemp: TempWriter,
	) {}

	async upload(file: UploadFile): Promise<string> {
		const temp = await this.writeTemp(file);
		try {
			let result = await this.run(this.settings.command, coreArgs(this.settings, 'upload', '--format', 'json', temp.path));
			// PicGo-Core before 3.0 has no `--format`; its readable output names the URL as well.
			if (result.code !== 0 && /unknown option.*--format/i.test(result.stderr)) {
				result = await this.run(this.settings.command, coreArgs(this.settings, 'upload', temp.path));
			}
			if (result.code !== 0) throw new CoreError(coreFailure(result));
			return parseCoreUpload(result.stdout);
		} finally {
			await temp.remove();
		}
	}

	/** The installed version, or an error that says why PicGo-Core could not be run. */
	async version(): Promise<string> {
		const result = await this.run(this.settings.command, ['-v']);
		if (result.code !== 0) throw new CoreError(coreFailure(result));
		return result.stdout.trim().split(/\r?\n/).pop() ?? '';
	}
}

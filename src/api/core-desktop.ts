import type { CommandRunner, TempWriter } from './core';

interface NodeModules {
	childProcess: typeof import('child_process');
	fs: typeof import('fs/promises');
	os: typeof import('os');
	path: typeof import('path');
}

const TIMEOUT_MS = 120000;
const MAX_OUTPUT = 4 * 1024 * 1024;

/**
 * Apps started from the Dock or Finder get a short PATH, so `picgo` and the `node` its launcher needs are often
 * missing. Add the usual install folders and the folder of the configured command.
 */
export function commandPath(command: string, current: string, platform: string, home: string, dirname: (p: string) => string): string {
	const separator = platform === 'win32' ? ';' : ':';
	const extra =
		platform === 'win32'
			? []
			: ['/usr/local/bin', '/opt/homebrew/bin', `${home}/.npm-global/bin`, `${home}/.volta/bin`, `${home}/.local/bin`];
	if (/[\\/]/.test(command)) extra.unshift(dirname(command));
	const parts = current.split(separator).filter(Boolean);
	for (const dir of extra) if (!parts.includes(dir)) parts.push(dir);
	return parts.join(separator);
}

/** cmd.exe needs quoting; refuse characters it would still interpret inside quotes. */
export function windowsArg(arg: string): string {
	if (/["%\r\n]/.test(arg)) throw new Error('Unsupported character in PicGo-Core argument');
	return /[\s&|<>^()]/.test(arg) ? `"${arg}"` : arg;
}

export function coreRunner({ childProcess, os, path }: NodeModules): CommandRunner {
	const windows = process.platform === 'win32';
	return (command, args) =>
		new Promise((resolve, reject) => {
			const env = { ...process.env, PATH: commandPath(command, process.env.PATH ?? '', process.platform, os.homedir(), (p) => path.dirname(p)) };
			// npm installs `picgo.cmd` on Windows, which Node can only start through the shell.
			const file = windows ? windowsArg(command) : command;
			const argv = windows ? args.map(windowsArg) : args;
			childProcess.execFile(
				file,
				argv,
				{ env, timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, windowsHide: true, shell: windows, encoding: 'utf8' },
				(error, stdout, stderr) => {
					const code = error ? (typeof error.code === 'number' ? error.code : null) : 0;
					if (error?.killed) {
						resolve({ code, stdout, stderr: `${stderr}\nTimed out after ${TIMEOUT_MS / 1000} s` });
						return;
					}
					if (error && code === null && !stderr) {
						reject(error instanceof Error ? error : new Error('PicGo-Core could not start'));
						return;
					}
					resolve({ code, stdout, stderr });
				},
			);
		});
}

/** One private folder per file in the system temp folder, so names never collide and the vault stays untouched. */
export function coreTempWriter({ fs, os, path }: NodeModules): TempWriter {
	return async (file) => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'picgo-obsidian-'));
		const name = file.fileName.replace(/[\\/:*?"<>|\r\n%]/g, '-') || 'image';
		const target = path.join(dir, name);
		await fs.writeFile(target, new Uint8Array(file.bytes));
		return { path: target, remove: () => fs.rm(dir, { recursive: true, force: true }) };
	};
}

export type { NodeModules };

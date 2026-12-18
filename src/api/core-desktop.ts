import type { CommandRunner, TempWriter } from './core';
import type { NodeChildProcess, NodeFs, NodeOs, NodePath, NodeProcess } from './node';

/** Node modules PicGo-Core needs, injected after `Platform.isDesktop` is checked. */
interface NodeModules {
	childProcess: NodeChildProcess;
	fs: NodeFs;
	os: NodeOs;
	path: NodePath;
	process: NodeProcess;
}

const TIMEOUT_MS = 120000;
const MAX_OUTPUT = 4 * 1024 * 1024;

/**
 * Folders where `picgo` and the `node` its launcher runs are usually installed, for when the login shell cannot
 * tell: Homebrew, npm, pnpm, Volta, fnm, mise and asdf, plus the folder of a command given as a full path.
 */
export function fallbackDirs(command: string, platform: string, home: string, dirname: (p: string) => string): string[] {
	const dirs: string[] = [];
	if (/[\\/]/.test(command)) dirs.push(dirname(command));
	if (platform === 'win32') return dirs;
	dirs.push(
		'/opt/homebrew/bin',
		'/usr/local/bin',
		`${home}/Library/pnpm`,
		`${home}/.local/share/pnpm`,
		`${home}/.npm-global/bin`,
		`${home}/.volta/bin`,
		`${home}/Library/Application Support/fnm/aliases/default/bin`,
		`${home}/.local/share/fnm/aliases/default/bin`,
		`${home}/.fnm/aliases/default/bin`,
		`${home}/.local/share/mise/shims`,
		`${home}/.asdf/shims`,
		`${home}/.local/bin`,
	);
	return dirs;
}

/**
 * Apps started from the Dock or Finder do not get the PATH of the user's terminal, so `picgo` and the `node` its
 * launcher needs are often missing. The PATH of the user's own shell comes first (version managers such as fnm set
 * it up in `.zshrc`), then the PATH Obsidian has, then the usual install folders.
 */
export function commandPath(
	command: string,
	current: string,
	platform: string,
	home: string,
	dirname: (p: string) => string,
	shellPath: string | null = null,
): string {
	const separator = platform === 'win32' ? ';' : ':';
	const parts: string[] = [];
	for (const dir of [
		...(shellPath ?? '').split(separator),
		...current.split(separator),
		...fallbackDirs(command, platform, home, dirname),
	]) {
		if (dir && !parts.includes(dir)) parts.push(dir);
	}
	return parts.join(separator);
}

const PATH_START = '__PICGO_SHELL_PATH_START__';
const PATH_END = '__PICGO_SHELL_PATH_END__';
const SHELL_TIMEOUT_MS = 5000;

/**
 * The script run in the user's interactive login shell. Whatever `.zshrc` prints is ignored: only the `PATH=` line
 * that `env` prints between the two markers counts. `env` works the same in zsh, bash and fish.
 */
export const SHELL_PATH_SCRIPT = `echo ${PATH_START}; /usr/bin/env; echo ${PATH_END}`;

export function parseShellPath(output: string): string | null {
	const start = output.lastIndexOf(PATH_START);
	if (start < 0) return null;
	const end = output.indexOf(PATH_END, start);
	if (end < 0) return null;
	const line = output
		.slice(start + PATH_START.length, end)
		.split(/\r?\n/)
		.find((entry) => entry.startsWith('PATH='));
	const path = line?.slice('PATH='.length).trim();
	return path ? path : null;
}

/** Runs the shell script; resolves stdout, or rejects on failure or timeout. */
export type ShellRunner = (shell: string, args: string[], timeoutMs: number) => Promise<string>;

/**
 * Reads the PATH of the user's login shell (`$SHELL -ilc`). Null on Windows, without a shell, or when the shell
 * fails or takes longer than a few seconds; the fallback folders still apply then.
 */
export async function readShellPath(platform: string, shell: string | undefined, run: ShellRunner): Promise<string | null> {
	if (platform === 'win32') return null;
	const program = shell || (platform === 'darwin' ? '/bin/zsh' : '/bin/sh');
	try {
		return parseShellPath(await run(program, ['-ilc', SHELL_PATH_SCRIPT], SHELL_TIMEOUT_MS));
	} catch {
		return null;
	}
}

/** Read once per Obsidian session, and only when PicGo-Core is actually run. */
let shellPathOnce: Promise<string | null> | null = null;

export function resetShellPathCache(): void {
	shellPathOnce = null;
}

function cachedShellPath({ childProcess, process: nodeProcess }: NodeModules): Promise<string | null> {
	shellPathOnce ??= readShellPath(nodeProcess.platform, nodeProcess.env.SHELL, (shell, args, timeout) =>
		new Promise((resolve, reject) => {
			const child = childProcess.execFile(
				shell,
				args,
				{ timeout, maxBuffer: MAX_OUTPUT, windowsHide: true, encoding: 'utf8' },
				(error, stdout) => (error ? reject(error instanceof Error ? error : new Error('Shell failed')) : resolve(stdout)),
			);
			// An interactive shell must never wait for input.
			child.stdin?.end();
		}),
	);
	return shellPathOnce;
}

/** cmd.exe needs quoting; refuse characters it would still interpret inside quotes. */
export function windowsArg(arg: string): string {
	if (/["%\r\n]/.test(arg)) throw new Error('Unsupported character in PicGo-Core argument');
	return /[\s&|<>^()]/.test(arg) ? `"${arg}"` : arg;
}

export function coreRunner(modules: NodeModules): CommandRunner {
	const { childProcess, os, path, process: nodeProcess } = modules;
	const windows = nodeProcess.platform === 'win32';
	return async (command, args) => {
		const shellPath = windows ? null : await cachedShellPath(modules);
		const PATH = commandPath(command, nodeProcess.env.PATH ?? '', nodeProcess.platform, os.homedir(), (p) => path.dirname(p), shellPath);
		return new Promise((resolve, reject) => {
			const env = { ...nodeProcess.env, PATH };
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
	};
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

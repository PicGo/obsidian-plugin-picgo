import * as childProcess from 'node:child_process';
import * as fsSync from 'node:fs';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CoreError, CoreUploader, coreArgs, coreFailure, parseCoreUpload, type CommandRunner } from '../src/api/core';
import {
	commandPath,
	coreRunner,
	coreTempWriter,
	fallbackDirs,
	parseShellPath,
	readShellPath,
	resetShellPathCache,
	SHELL_PATH_SCRIPT,
	windowsArg,
} from '../src/api/core-desktop';

const file = { fileName: '图 1.png', contentType: 'image/png', bytes: new Uint8Array([137, 80, 78, 71]).buffer };

describe('PicGo-Core output', () => {
	it('takes the URL from the last JSON line', () => {
		expect(parseCoreUpload('[PicGo INFO] ok\n[{"imgUrl":"https://e.org/a.png","fileName":"a.png"}]\n')).toBe('https://e.org/a.png');
		expect(parseCoreUpload('[not json\n[{"imgUrl":"https://e.org/b.png"}]')).toBe('https://e.org/b.png');
	});

	it.each(['', 'done', '[{"imgUrl":"http://e.org/a.png"}]', '[{}]', '[{"imgUrl":"https://a"},{"imgUrl":"https://b"}]'])(
		'rejects %s',
		(stdout) => {
			expect(() => parseCoreUpload(stdout)).toThrow(CoreError);
		},
	);

	it('reads the readable output of versions without --format', () => {
		expect(parseCoreUpload('[PicGo INFO]: Before upload\n\u001b[32m[PicGo SUCCESS]: \u001b[0m\nhttps://e.org/c.png\n')).toBe('https://e.org/c.png');
	});

	it('finds the PicGo error even when the command exits with 0', () => {
		const stdout = '[PicGo WARN]: failed\n[PicGo ERROR]: Error: Can not find smms config!\n    at Object.handle (x.js:1:1)\n';
		expect(() => parseCoreUpload(stdout)).toThrow('Can not find smms config!');
	});

	it('explains a failure with the last stderr line, without colours', () => {
		expect(coreFailure({ code: 1, stdout: '', stderr: '\u001b[31m[PicGo ERROR]\u001b[0m\nUpload failed: bad token\n' })).toBe(
			'Upload failed: bad token',
		);
		expect(coreFailure({ code: 2, stdout: '', stderr: '' })).toBe('exit code 2');
	});

	it('passes the config file before the command', () => {
		expect(coreArgs({ command: 'picgo', config: '' }, 'upload')).toEqual(['upload']);
		expect(coreArgs({ command: 'picgo', config: '/c.json' }, 'upload')).toEqual(['-c', '/c.json', 'upload']);
	});
});

describe('CoreUploader', () => {
	it('uploads a temporary copy and always removes it', async () => {
		const calls: string[][] = [];
		let removed = 0;
		const ok: CommandRunner = async (command, args) => {
			calls.push([command, ...args]);
			return { code: 0, stdout: '[{"imgUrl":"https://e.org/x.png"}]', stderr: '' };
		};
		const temp = async () => ({ path: '/tmp/x/a.png', remove: async () => void removed++ });
		const uploader = new CoreUploader({ command: '/bin/picgo', config: '/c.json' }, ok, temp);
		expect(await uploader.upload(file)).toBe('https://e.org/x.png');
		expect(calls).toEqual([['/bin/picgo', '-c', '/c.json', 'upload', '--format', 'json', '/tmp/x/a.png']]);
		const failing = new CoreUploader({ command: 'picgo', config: '' }, async () => ({ code: 1, stdout: '', stderr: 'no uploader' }), temp);
		await expect(failing.upload(file)).rejects.toMatchObject({ reason: 'no uploader' });
		expect(removed).toBe(2);
	});

	it('falls back to readable output for PicGo-Core without --format', async () => {
		const calls: string[][] = [];
		const old: CommandRunner = async (_command, args) => {
			calls.push(args);
			return args.includes('--format')
				? { code: 1, stdout: '', stderr: "error: unknown option '--format'" }
				: { code: 0, stdout: '[PicGo SUCCESS]:\nhttps://e.org/o.png', stderr: '' };
		};
		const uploader = new CoreUploader({ command: 'picgo', config: '' }, old, async () => ({ path: '/t/a.png', remove: async () => {} }));
		expect(await uploader.upload(file)).toBe('https://e.org/o.png');
		expect(calls).toEqual([['upload', '--format', 'json', '/t/a.png'], ['upload', '/t/a.png']]);
	});
});

describe('desktop runner', () => {
	const dirs: string[] = [];
	afterAll(async () => {
		for (const dir of dirs) await fs.rm(dir, { recursive: true, force: true });
	});

	it('adds install folders and the folder of the command to PATH', () => {
		const result = commandPath('/opt/n/bin/picgo', '/usr/bin', 'darwin', '/Users/a', (p) => path.posix.dirname(p));
		expect(result.split(':')).toEqual(expect.arrayContaining(['/usr/bin', '/opt/n/bin', '/usr/local/bin', '/opt/homebrew/bin']));
		expect(commandPath('picgo', 'C:\\x', 'win32', 'C:\\Users\\a', (p) => path.win32.dirname(p))).toBe('C:\\x');
	});

	it('quotes Windows arguments and refuses what cmd.exe would expand', () => {
		expect(windowsArg('C:\\Program Files\\picgo.cmd')).toBe('"C:\\Program Files\\picgo.cmd"');
		expect(windowsArg('upload')).toBe('upload');
		expect(() => windowsArg('%PATH%')).toThrow();
		expect(() => windowsArg('a"b')).toThrow();
	});

	it.skipIf(process.platform === 'win32')('runs a real command and cleans up the temporary file', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fake-picgo-'));
		dirs.push(dir);
		const log = path.join(dir, 'args.json');
		const script = path.join(dir, 'picgo');
		await fs.writeFile(
			script,
			`#!/usr/bin/env node
const fs = require('fs');
const args = process.argv.slice(2);
if (args[0] === '-v') { console.log('1.8.0'); process.exit(0); }
const input = args[args.length - 1];
fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({ args, exists: fs.existsSync(input), size: fs.statSync(input).size }));
console.error('[PicGo INFO] uploading');
console.log(JSON.stringify([{ imgUrl: 'https://e.org/' + encodeURIComponent(require('path').basename(input)) }]));
`,
			{ mode: 0o755 },
		);
		const modules = { childProcess, fs, os, path, process };
		const uploader = new CoreUploader({ command: script, config: '' }, coreRunner(modules), coreTempWriter(modules));
		expect(await uploader.version()).toBe('1.8.0');
		expect(await uploader.upload(file)).toBe(`https://e.org/${encodeURIComponent('图 1.png')}`);
		const seen = JSON.parse(await fs.readFile(log, 'utf8')) as { args: string[]; exists: boolean; size: number };
		expect(seen.exists).toBe(true);
		expect(seen.size).toBe(4);
		expect(seen.args.slice(0, 3)).toEqual(['upload', '--format', 'json']);
		expect(fsSync.existsSync(seen.args[3]!)).toBe(false);
	});

	it('reports a command that does not exist', async () => {
		const modules = { childProcess, fs, os, path, process };
		const uploader = new CoreUploader({ command: '/nonexistent/picgo', config: '' }, coreRunner(modules), coreTempWriter(modules));
		await expect(uploader.version()).rejects.toThrow();
	});
});

describe('PATH of the user shell', () => {
	it('reads only the PATH between the markers, whatever the shell prints around it', () => {
		const output = 'Welcome!\nPATH=/noise\n__PICGO_SHELL_PATH_START__\nHOME=/Users/a\nPATH=/Users/a/Library/pnpm:/fnm/bin:/usr/bin\n__PICGO_SHELL_PATH_END__\nbye';
		expect(parseShellPath(output)).toBe('/Users/a/Library/pnpm:/fnm/bin:/usr/bin');
		expect(parseShellPath('PATH=/x')).toBeNull();
		expect(parseShellPath('__PICGO_SHELL_PATH_START__\nPATH=/x')).toBeNull();
	});

	it('asks the interactive login shell, falls back to zsh on macOS, and gives up quietly', async () => {
		const calls: string[] = [];
		const run = async (shell: string, args: string[], timeout: number) => {
			calls.push(`${shell} ${args[0]!} ${timeout}`);
			expect(args[1]).toBe(SHELL_PATH_SCRIPT);
			return `__PICGO_SHELL_PATH_START__\nPATH=/from/${shell}\n__PICGO_SHELL_PATH_END__`;
		};
		expect(await readShellPath('darwin', '/bin/bash', run)).toBe('/from//bin/bash');
		expect(await readShellPath('darwin', undefined, run)).toBe('/from//bin/zsh');
		expect(calls).toEqual(['/bin/bash -ilc 5000', '/bin/zsh -ilc 5000']);
		expect(await readShellPath('win32', 'cmd', run)).toBeNull();
		expect(await readShellPath('linux', '/bin/bash', () => Promise.reject(new Error('timeout')))).toBeNull();
	});

	it('puts the shell PATH first, then Obsidian PATH, then the install folders, without duplicates', () => {
		const result = commandPath('/Users/a/Library/pnpm/picgo', '/usr/bin:/bin', 'darwin', '/Users/a', (p) => path.posix.dirname(p), '/fnm/bin:/usr/bin');
		const parts = result.split(':');
		expect(parts.slice(0, 3)).toEqual(['/fnm/bin', '/usr/bin', '/bin']);
		expect(parts).toContain('/Users/a/Library/pnpm');
		expect(parts).toContain('/opt/homebrew/bin');
		expect(new Set(parts).size).toBe(parts.length);
		expect(fallbackDirs('picgo', 'darwin', '/Users/a', (p) => path.posix.dirname(p))).toEqual(
			expect.arrayContaining(['/Users/a/Library/pnpm', '/Users/a/.local/share/pnpm', '/Users/a/.volta/bin', '/Users/a/.asdf/shims']),
		);
		expect(fallbackDirs('C:\\tools\\picgo.cmd', 'win32', 'C:\\Users\\a', (p) => path.win32.dirname(p))).toEqual(['C:\\tools']);
	});

	it.skipIf(process.platform === 'win32')('finds node through the login shell when Obsidian has a short PATH', async () => {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fake-shell-'));
		const nodeDir = path.join(dir, 'node-bin');
		await fs.mkdir(nodeDir);
		await fs.symlink(process.execPath, path.join(nodeDir, 'node'));
		// Like a pnpm launcher: it needs `node` on PATH.
		const script = path.join(dir, 'cli.cjs');
		await fs.writeFile(script, "console.log(require('child_process').execSync('command -v node').toString().trim())");
		const picgo = path.join(dir, 'picgo');
		await fs.writeFile(picgo, `#!/bin/sh\nexec node ${JSON.stringify(script)} "$@"\n`, { mode: 0o755 });
		// A shell whose rc file prints noise and sets up PATH, as fnm does in .zshrc.
		const shell = path.join(dir, 'shell');
		await fs.writeFile(shell, `#!/bin/sh\necho "rc noise"\nPATH=${JSON.stringify(nodeDir)}:$PATH exec /bin/sh -c "$2"\n`, { mode: 0o755 });
		const saved = { PATH: process.env.PATH, SHELL: process.env.SHELL };
		process.env.PATH = '/usr/bin:/bin';
		process.env.SHELL = shell;
		resetShellPathCache();
		try {
			const run = coreRunner({ childProcess, fs, os, path, process });
			const result = await run(picgo, []);
			expect(result.code).toBe(0);
			expect(result.stdout.trim()).toBe(path.join(nodeDir, 'node'));
		} finally {
			process.env.PATH = saved.PATH;
			process.env.SHELL = saved.SHELL;
			resetShellPathCache();
			await fs.rm(dir, { recursive: true, force: true });
		}
	});
});

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { checkVersion, checkVersionFiles, isPrerelease, packageRelease, syncVersion, verifyArchive } from '../scripts/release-lib.mjs';

let root: string;
const dist = () => join(root, 'dist');

function setVersion(version: string, options: { pkg?: string; versions?: Record<string, string>; id?: string } = {}) {
	writeFileSync(join(root, 'manifest.json'), JSON.stringify({ id: options.id ?? 'picgo', version, minAppVersion: '1.11.4' }));
	writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'p', version: options.pkg ?? version }));
	writeFileSync(join(root, 'versions.json'), JSON.stringify(options.versions ?? { [version]: '1.11.4' }));
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'release-'));
	setVersion('1.2.3');
	writeFileSync(join(root, 'main.js'), '// plugin\n');
	writeFileSync(join(root, 'data.json'), 'private');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function checkAssets(tag: string, names: string[]) {
	const { archive } = packageRelease(tag, root);
	expect(readdirSync(dist()).sort()).toEqual([...names, `picgo-${tag}.zip`].sort());
	const entries = unzipSync(new Uint8Array(readFileSync(archive)));
	expect(Object.keys(entries).sort()).toEqual(names.map((name) => `picgo/${name}`).sort());
	for (const name of names) {
		const expected = readFileSync(join(root, name));
		expect(readFileSync(join(dist(), name)).equals(expected)).toBe(true);
		expect(Buffer.from(entries[`picgo/${name}`]!).equals(expected)).toBe(true);
	}
	return entries;
}

describe('versions', () => {
	it.each(['1.2.3', '0.1.0-alpha', '0.1.0-alpha.0', '1.0.0-beta', '1.0.0-beta.12'])('accepts %s', (version) => {
		expect(checkVersion(version)).toBe(version);
	});
	it.each(['v1.2.3', '1.02.3', '1.2', '1/2/3', '1.2.3-rc.1', '1.2.3-0', '1.2.3-alpha.01', '', undefined])('refuses %s', (version) => {
		expect(() => checkVersion(version)).toThrow();
	});
	it('marks pre-releases', () => {
		expect(isPrerelease('0.1.0-alpha.1')).toBe(true);
		expect(isPrerelease('1.0.0')).toBe(false);
	});
});

describe('syncVersion after bump-version', () => {
	it('makes manifest.json and versions.json follow package.json, with tabs', () => {
		setVersion('1.2.3', { pkg: '1.3.0', versions: { '1.2.3': '1.11.4' } });
		writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'p', version: '1.3.0' }, null, 2) + '\n');
		const result = syncVersion(root);
		expect(result).toEqual({ version: '1.3.0', changed: ['package.json', 'manifest.json', 'versions.json'] });
		expect((JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as { version: string }).version).toBe('1.3.0');
		expect(JSON.parse(readFileSync(join(root, 'versions.json'), 'utf8'))).toEqual({ '1.2.3': '1.11.4', '1.3.0': '1.11.4' });
		expect(readFileSync(join(root, 'package.json'), 'utf8')).toBe('{\n\t"name": "p",\n\t"version": "1.3.0"\n}\n');
		expect(() => checkVersionFiles(root, '1.3.0')).not.toThrow();
		expect(syncVersion(root).changed).toEqual([]);
	});

	it('refuses a version Obsidian releases cannot use', () => {
		setVersion('1.2.3', { pkg: '1.2.4-0' });
		expect(() => syncVersion(root)).toThrow(/x\.y\.z/);
	});
});

describe('packageRelease', () => {
	it('stages only installable files', () => {
		checkAssets('1.2.3', ['main.js', 'manifest.json']);
	});

	it('includes styles.css in both places when present', () => {
		writeFileSync(join(root, 'styles.css'), '/* styles */');
		checkAssets('1.2.3', ['main.js', 'manifest.json', 'styles.css']);
	});

	it('requires an exact match for pre-releases', () => {
		expect(() => packageRelease('0.1.0-alpha', root)).toThrow();
		setVersion('0.1.0-alpha');
		expect(() => packageRelease('0.1.0', root)).toThrow();
		const entries = checkAssets('0.1.0-alpha', ['main.js', 'manifest.json']);
		expect((JSON.parse(Buffer.from(entries['picgo/manifest.json']!).toString()) as { version: string }).version).toBe('0.1.0-alpha');
	});

	it.each([
		['1.2.4', '1.2.3'],
		['v1.2.3', 'v1.2.3'],
		['1.2.3-rc', '1.2.3-rc'],
		['1.02.3', '1.02.3'],
		['1.2', '1.2'],
		['1/2/3', '1/2/3'],
	])('refuses tag %s without creating dist/', (tag, version) => {
		setVersion(version);
		expect(() => packageRelease(tag, root)).toThrow();
		expect(existsSync(dist())).toBe(false);
	});

	it('refuses version files that disagree', () => {
		setVersion('1.2.3', { pkg: '1.2.2' });
		expect(() => packageRelease('1.2.3', root)).toThrow(/package\.json/);
		setVersion('1.2.3', { versions: {} });
		expect(() => packageRelease('1.2.3', root)).toThrow(/versions\.json/);
		expect(existsSync(dist())).toBe(false);
	});

	it('reports an unreadable manifest', () => {
		writeFileSync(join(root, 'manifest.json'), 'not JSON');
		expect(() => packageRelease('1.2.3', root)).toThrow(/manifest\.json/);
		unlinkSync(join(root, 'manifest.json'));
		expect(() => packageRelease('1.2.3', root)).toThrow(/manifest\.json/);
		expect(existsSync(dist())).toBe(false);
	});

	it('refuses another plugin id, a missing or empty bundle, and stale output', () => {
		setVersion('1.2.3', { id: 'other' });
		expect(() => packageRelease('1.2.3', root)).toThrow(/id/);
		setVersion('1.2.3');
		writeFileSync(join(root, 'main.js'), '');
		expect(() => packageRelease('1.2.3', root)).toThrow(/Empty/);
		unlinkSync(join(root, 'main.js'));
		expect(() => packageRelease('1.2.3', root)).toThrow();
		writeFileSync(join(root, 'main.js'), '// plugin\n');
		mkdirSync(dist());
		writeFileSync(join(dist(), 'styles.css'), 'old');
		expect(() => packageRelease('1.2.3', root)).toThrow(/dist/);
	});
});

describe('verifyArchive', () => {
	it('rejects a corrupt or different archive', () => {
		const main = join(root, 'main.js');
		const archive = join(root, 'bad.zip');
		writeFileSync(archive, 'broken');
		expect(() => verifyArchive(archive, [main])).toThrow(/Corrupt/);
		const cases: Record<string, Uint8Array>[] = [
			{ 'picgo/main.js': strToU8('wrong') },
			{ 'main.js': strToU8('// plugin\n') },
			{ 'picgo/main.js': strToU8('// plugin\n'), 'picgo/data.json': strToU8('extra') },
		];
		for (const entries of cases) {
			writeFileSync(archive, zipSync(entries));
			expect(() => verifyArchive(archive, [main])).toThrow();
		}
		writeFileSync(archive, zipSync({ 'picgo/main.js': strToU8('// plugin\n') }));
		expect(() => verifyArchive(archive, [main])).not.toThrow();
	});
});

describe('pnpm release', () => {
	const script = join(__dirname, '..', 'scripts', 'release.mjs');
	const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

	/** A repository on main with a stand-in for bump-version that writes `next` into package.json like it does. */
	function repo(next: string) {
		setVersion('1.2.3');
		const bin = join(root, 'node_modules', '.bin');
		mkdirSync(bin, { recursive: true });
		const bump = join(bin, 'bump-version');
		writeFileSync(
			bump,
			`#!/usr/bin/env node\nconst fs = require('fs');\nconst args = process.argv.slice(2);\nfs.writeFileSync('args.json', JSON.stringify(args));\nif (args.includes('-d')) process.exit(0);\nconst pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));\npkg.version = ${JSON.stringify(next)};\nfs.writeFileSync('package.json', JSON.stringify(pkg, null, 2) + '\\n');\n`,
			{ mode: 0o755 },
		);
		writeFileSync(join(root, '.gitignore'), 'node_modules\nargs.json\n');
		git(root, 'init', '-q', '-b', 'main');
		git(root, 'config', 'user.email', 'test@example.com');
		git(root, 'config', 'user.name', 'Test');
		git(root, 'add', '.');
		git(root, 'commit', '-q', '-m', 'init');
	}
	const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' });

	it.skipIf(process.platform === 'win32')('commits the three version files and tags the version without v', () => {
		repo('1.3.0');
		const result = run('-t', 'minor', '-y');
		expect(result.status).toBe(0);
		expect(JSON.parse(readFileSync(join(root, 'args.json'), 'utf8'))).toEqual(['-t', 'minor', '-y', '--no-changelog', '--no-tag', '--skipCommit']);
		expect(git(root, 'log', '-1', '--format=%s')).toBe('chore: release 1.3.0');
		expect(git(root, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort()).toEqual(['manifest.json', 'package.json', 'versions.json']);
		expect(git(root, 'tag')).toBe('1.3.0');
		expect(git(root, 'cat-file', '-t', '1.3.0')).toBe('tag');
		expect(git(root, 'status', '--porcelain')).toBe('');
		expect(() => checkVersionFiles(root, '1.3.0')).not.toThrow();
	});

	it.skipIf(process.platform === 'win32')('leaves everything as it was for a version Obsidian cannot use', () => {
		repo('1.3.0-rc.0');
		const result = run('-y');
		expect(result.status).toBe(1);
		expect(git(root, 'status', '--porcelain')).toBe('');
		expect(git(root, 'tag')).toBe('');
	});

	it.skipIf(process.platform === 'win32')('refuses a dirty tree or another branch, and changes nothing on a dry run', () => {
		repo('1.3.0');
		writeFileSync(join(root, 'main.js'), 'changed');
		expect(run('-y').status).toBe(1);
		git(root, 'checkout', '-q', '--', 'main.js');
		git(root, 'checkout', '-q', '-b', 'feature');
		expect(run('-y').status).toBe(1);
		git(root, 'checkout', '-q', 'main');
		expect(run('-y', '-d').status).toBe(0);
		expect(git(root, 'log', '--format=%s')).toBe('init');
		expect(git(root, 'status', '--porcelain')).toBe('');
	});
});

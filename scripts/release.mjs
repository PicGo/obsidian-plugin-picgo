// `pnpm release [bump-version options]`: the PicGo release flow (same version prompt as PicGo-Core, through
// @picgo/bump-version), adapted to an Obsidian plugin:
//   1. bump-version picks the next version and writes package.json (no changelog, commit or tag of its own);
//   2. manifest.json and versions.json follow it;
//   3. one commit `chore: release X` and an annotated tag `X` without `v`, as Obsidian requires.
// Nothing is pushed unless --push is given; pushing the tag publishes the release.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkVersionFiles, isPrerelease, syncVersion } from './release-lib.mjs';

const root = process.cwd();
const args = process.argv.slice(2);
const dry = args.includes('-d') || args.includes('--dry');
const push = args.includes('--push');
const forwarded = args.filter((arg) => arg !== '--push');
const git = (...command) => execFileSync('git', command, { cwd: root, encoding: 'utf8' }).trim();
const fail = (message) => {
	console.error(message);
	process.exit(1);
};

if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') fail('Release from the main branch.');
if (git('status', '--porcelain')) fail('Commit or stash your changes first: the release commit must contain only the version files.');

const packagePath = join(root, 'package.json');
const original = readFileSync(packagePath, 'utf8');
const originals = Object.fromEntries(['manifest.json', 'versions.json'].map((name) => [name, readFileSync(join(root, name), 'utf8')]));
const bump = spawnSync(join(root, 'node_modules', '.bin', 'bump-version'), [...forwarded, '--no-changelog', '--no-tag', '--skipCommit'], {
	cwd: root,
	stdio: 'inherit',
	shell: process.platform === 'win32',
});
if (bump.status !== 0) fail('bump-version failed.');
if (dry) process.exit(0);

const previous = JSON.parse(original).version;
if (JSON.parse(readFileSync(packagePath, 'utf8')).version === previous) {
	console.log('Version unchanged, nothing to release.');
	process.exit(0);
}

let version;
try {
	({ version } = syncVersion(root));
	checkVersionFiles(root, version);
} catch (error) {
	// Put the files back so a refused version leaves the tree as it was.
	writeFileSync(packagePath, original);
	for (const [name, text] of Object.entries(originals)) writeFileSync(join(root, name), text);
	fail(error instanceof Error ? error.message : String(error));
}

git('add', 'package.json', 'manifest.json', 'versions.json');
git('commit', '-m', `chore: release ${version}`);
git('tag', '-a', version, '-m', version);
console.log(`Committed and tagged ${version}${isPrerelease(version) ? ' (pre-release)' : ''}.`);

if (push) {
	git('push', 'origin', 'main');
	git('push', 'origin', version);
	console.log(`Pushed main and ${version}; the release workflow publishes it.`);
} else {
	console.log(`Check the commit and tag, then publish with:\n  git push origin main\n  git push origin ${version}`);
}

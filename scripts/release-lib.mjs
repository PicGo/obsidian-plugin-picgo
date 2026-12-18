// Release helpers shared by `pnpm release` (local version bump) and the release workflow (packaging).
// Plain Node and fflate only, so neither step needs Python or a system zip tool.
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';

export const PLUGIN_ID = 'picgo';

const NUMBER = '(?:0|[1-9][0-9]*)';
/**
 * Versions Obsidian and this repository accept: `x.y.z`, or a pre-release `x.y.z-alpha` / `x.y.z-beta`, optionally
 * numbered (`x.y.z-alpha.1`, as `bump-version -t prerelease -a` makes). The release tag is exactly this version,
 * without a `v` prefix, because Obsidian looks up the release whose tag equals `manifest.json`'s version.
 */
export const VERSION_PATTERN = new RegExp(`^${NUMBER}\\.${NUMBER}\\.${NUMBER}(?:-(?:alpha|beta)(?:\\.${NUMBER})?)?$`);

export function isPrerelease(version) {
	return version.includes('-');
}

export function checkVersion(version) {
	if (typeof version !== 'string' || !VERSION_PATTERN.test(version)) {
		throw new Error(`Expected x.y.z, x.y.z-alpha or x.y.z-beta (optionally .N), got ${String(version)}`);
	}
	return version;
}

function readJson(root, name) {
	try {
		return JSON.parse(readFileSync(join(root, name), 'utf8'));
	} catch (error) {
		throw new Error(`Cannot read ${name}: ${error instanceof Error ? error.message : String(error)}`);
	}
}

/** The repository writes JSON with tabs and a final newline (see .editorconfig). */
function writeJson(root, name, value) {
	writeFileSync(join(root, name), `${JSON.stringify(value, null, '\t')}\n`);
}

/**
 * Makes `manifest.json` and `versions.json` follow the version in `package.json`, and writes `package.json` back
 * with tabs (bump-version writes two spaces). `versions.json` maps each version to the `minAppVersion` it needs.
 * Returns the files that changed.
 */
export function syncVersion(root) {
	const pkg = readJson(root, 'package.json');
	const version = checkVersion(pkg.version);
	const manifest = readJson(root, 'manifest.json');
	if (manifest.id !== PLUGIN_ID) throw new Error('Plugin id must match the picgo/ installation directory');
	if (typeof manifest.minAppVersion !== 'string' || !manifest.minAppVersion) throw new Error('manifest.json has no minAppVersion');
	const versions = readJson(root, 'versions.json');
	const changed = [];
	const before = readFileSync(join(root, 'package.json'), 'utf8');
	writeJson(root, 'package.json', pkg);
	if (readFileSync(join(root, 'package.json'), 'utf8') !== before) changed.push('package.json');
	if (manifest.version !== version) {
		manifest.version = version;
		writeJson(root, 'manifest.json', manifest);
		changed.push('manifest.json');
	}
	if (versions[version] !== manifest.minAppVersion) {
		versions[version] = manifest.minAppVersion;
		writeJson(root, 'versions.json', versions);
		changed.push('versions.json');
	}
	return { version, changed };
}

/** Checks that package.json, manifest.json and versions.json agree, e.g. before tagging or publishing. */
export function checkVersionFiles(root, tag) {
	const pkg = readJson(root, 'package.json');
	const manifest = readJson(root, 'manifest.json');
	const versions = readJson(root, 'versions.json');
	checkVersion(tag);
	if (manifest.version !== tag) throw new Error(`Tag ${tag} does not match manifest.json version ${String(manifest.version)}`);
	if (pkg.version !== tag) throw new Error(`Tag ${tag} does not match package.json version ${String(pkg.version)}`);
	if (versions[tag] !== manifest.minAppVersion) throw new Error(`versions.json must map ${tag} to minAppVersion ${String(manifest.minAppVersion)}`);
	if (manifest.id !== PLUGIN_ID) throw new Error('Plugin id must match the picgo/ installation directory');
}

/** Checks that the archive holds exactly `picgo/<name>` for each file, byte for byte. */
export function verifyArchive(archivePath, files) {
	let entries;
	try {
		entries = unzipSync(new Uint8Array(readFileSync(archivePath)));
	} catch (error) {
		throw new Error(`Corrupt installation ZIP: ${error instanceof Error ? error.message : String(error)}`);
	}
	const expected = new Map(files.map((file) => [`${PLUGIN_ID}/${file.split(/[\\/]/).pop()}`, file]));
	const names = Object.keys(entries).sort();
	if (JSON.stringify(names) !== JSON.stringify([...expected.keys()].sort())) throw new Error('Unexpected installation ZIP entries');
	for (const [name, file] of expected) {
		if (!Buffer.from(entries[name]).equals(readFileSync(file))) throw new Error(`ZIP does not match standalone asset: ${name}`);
	}
}

/**
 * Stages the release assets in a fresh `dist/`: `main.js`, `manifest.json`, `styles.css` when present, and
 * `picgo-<tag>.zip` with the same files under `picgo/`, ready to unzip into `.obsidian/plugins/`.
 */
export function packageRelease(tag, root) {
	checkVersionFiles(root, tag);
	if (!statSync(join(root, 'main.js')).size) throw new Error('Empty main.js');
	const dist = join(root, 'dist');
	// Refuse stale output: every file here is published.
	if (existsSync(dist)) throw new Error('dist/ already exists');
	mkdirSync(dist);
	const names = ['main.js', 'manifest.json', ...(existsSync(join(root, 'styles.css')) ? ['styles.css'] : [])];
	const files = names.map((name) => {
		copyFileSync(join(root, name), join(dist, name));
		return join(dist, name);
	});
	const archive = join(dist, `${PLUGIN_ID}-${tag}.zip`);
	const entries = Object.fromEntries(names.map((name) => [`${PLUGIN_ID}/${name}`, new Uint8Array(readFileSync(join(dist, name)))]));
	writeFileSync(archive, zipSync(entries, { level: 9 }), { flag: 'wx' });
	verifyArchive(archive, files);
	return { archive, files };
}

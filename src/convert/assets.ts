import type { AssetKind, AssetRef, ResolvedFile } from './types';

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const HASH_PREFIX_LENGTH = 'assets/'.length + 8 + 1;

/** FNV-1a (32 bit) over the UTF-8 bytes, as 8 lower-case hex digits. */
function fnv1a32(text: string): string {
	let hash = FNV_OFFSET_BASIS;
	for (const byte of new TextEncoder().encode(text)) {
		hash = Math.imul(hash ^ byte, FNV_PRIME) >>> 0;
	}
	return hash.toString(16).padStart(8, '0');
}

// The Hub rejects `\ / : ? #` and control characters in decoded link segments; `%` is replaced as well.
const UNSAFE_NAME_CHARS = '\\/:?#%';

function isUnsafeNameChar(char: string): boolean {
	const code = char.charCodeAt(0);
	if (char.length === 1 && code >= 0xd800 && code <= 0xdfff) return true; // lone surrogate
	return code <= 0x1f || (code >= 0x7f && code <= 0x9f) || UNSAFE_NAME_CHARS.includes(char);
}

function safeFileName(fileName: string): string {
	let out = '';
	// Iterating by code point keeps pairs together and yields a lone surrogate as a single unit.
	for (const char of fileName) out += isUnsafeNameChar(char) ? '-' : char;
	return out.replace(/^\.+/, '') || 'file';
}

/** `assets/<hash of the vault path>-<safe file name>`; this is the decoded path the Hub stores. */
export function syntheticPath(vaultPath: string, fileName: string): string {
	return `assets/${fnv1a32(vaultPath)}-${safeFileName(fileName)}`;
}

/**
 * Link target for a synthetic path: every segment is percent-encoded so the Hub's per-segment
 * `decodeURIComponent` gives the path back. `! ' ( ) *` are encoded too because `encodeURIComponent`
 * leaves them alone and parentheses would end the link early.
 */
export function markdownHref(path: string): string {
	return path
		.split('/')
		.map((segment) => encodeURIComponent(segment).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`))
		.join('/');
}

function withSuffix(path: string, number: number): string {
	const dot = path.lastIndexOf('.');
	return dot >= HASH_PREFIX_LENGTH ? `${path.slice(0, dot)}-${number}${path.slice(dot)}` : `${path}-${number}`;
}

/** Collects the files a note embeds. One entry per vault path, in order of first use. */
export class AssetRegistry {
	private readonly byVaultPath = new Map<string, AssetRef>();
	private readonly usedPaths = new Set<string>();

	add(file: ResolvedFile, kind: AssetKind): AssetRef {
		const existing = this.byVaultPath.get(file.vaultPath);
		if (existing) return existing;

		const base = syntheticPath(file.vaultPath, file.name);
		let path = base;
		for (let number = 2; this.usedPaths.has(path); number++) path = withSuffix(base, number);

		const ref: AssetRef = { path, vaultPath: file.vaultPath, fileName: file.name, kind };
		this.usedPaths.add(path);
		this.byVaultPath.set(file.vaultPath, ref);
		return ref;
	}

	list(): AssetRef[] {
		return [...this.byVaultPath.values()];
	}
}

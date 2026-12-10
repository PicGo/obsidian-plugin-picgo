/**
 * Resolves a `./x` or `../x` link against the folder of the note that holds it.
 * Returns null when the link is not relative, climbs out of the vault, or names no file.
 * The result is not normalized further; callers pass it to `normalizePath`.
 */
export function resolveRelativePath(sourcePath: string, linkpath: string): string | null {
	if (!linkpath.startsWith('./') && !linkpath.startsWith('../')) return null;
	const parts = sourcePath.split('/');
	parts.pop();
	for (const segment of linkpath.split('/')) {
		if (segment === '' || segment === '.') continue;
		if (segment === '..') {
			if (parts.length === 0) return null;
			parts.pop();
		} else {
			parts.push(segment);
		}
	}
	return parts.length > 0 ? parts.join('/') : null;
}

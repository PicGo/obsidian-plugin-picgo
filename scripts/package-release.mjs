// Release workflow step: `node scripts/package-release.mjs <tag>` stages dist/ for the GitHub release.
import { packageRelease } from './release-lib.mjs';

const tag = process.argv[2];
try {
	const { archive, files } = packageRelease(tag ?? '', process.cwd());
	console.log([...files, archive].join('\n'));
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exit(1);
}

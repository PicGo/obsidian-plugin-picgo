import { placeholderFor } from './placeholders';
import type { AssetKind, AssetRef, ResolvedFile } from './types';

/** Collects the files a note embeds. One entry per vault path, in order of first use. */
export class AssetRegistry {
	private readonly byVaultPath = new Map<string, AssetRef>();

	constructor(private readonly nonce: string) {}

	add(file: ResolvedFile, kind: AssetKind): AssetRef {
		const existing = this.byVaultPath.get(file.vaultPath);
		if (existing) return existing;

		const ref: AssetRef = {
			placeholder: placeholderFor(this.byVaultPath.size, this.nonce),
			vaultPath: file.vaultPath,
			fileName: file.name,
			kind,
		};
		this.byVaultPath.set(file.vaultPath, ref);
		return ref;
	}

	list(): AssetRef[] {
		return [...this.byVaultPath.values()];
	}
}

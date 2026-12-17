import { getLanguage, normalizePath, type App, type TFile } from 'obsidian';
import { FM_PAGE, FM_URL } from '../constants';
import type { LinkResolver } from '../convert/types';
import type { ConvertInput } from '../convert/types';
import type { NoteAccess } from '../publish/flow';
import { readBinding, type PageBinding } from '../publish/binding';
import { resolveRelativePath } from '../publish/paths';

function frontmatterOf(app: App, file: TFile): Record<string, unknown> | undefined {
	return app.metadataCache.getFileCache(file)?.frontmatter;
}

/**
 * `getFirstLinkpathDest`, plus `./x` and `../x` links, which are resolved against the folder of the
 * note first (a link without extension may name a `.md` note).
 */
function lookup(app: App, linkpath: string, sourcePath: string): TFile | null {
	const relative = resolveRelativePath(sourcePath, linkpath);
	if (relative !== null) {
		const exact = app.vault.getFileByPath(normalizePath(relative));
		if (exact) return exact;
		const note = app.vault.getFileByPath(normalizePath(`${relative}.md`));
		if (note) return note;
	}
	return app.metadataCache.getFirstLinkpathDest(linkpath, sourcePath);
}

export function createLinkResolver(app: App, sourcePath: string): LinkResolver {
	return {
		file(linkpath) {
			const file = lookup(app, linkpath, sourcePath);
			if (!file) return null;
			return { vaultPath: file.path, name: file.name, extension: file.extension.toLowerCase() };
		},
		note(linkpath) {
			const file = lookup(app, linkpath, sourcePath);
			if (!file || file.extension.toLowerCase() !== 'md') return null;
			return { vaultPath: file.path, publishedUrl: readBinding(frontmatterOf(app, file)).url };
		},
	};
}

/** Reads the page binding of a note from the metadata cache. */
export function bindingOf(app: App, file: TFile): PageBinding {
	return readBinding(frontmatterOf(app, file));
}

/**
 * The note being published. Writes only `picgo-page` and `picgo-url` through `processFrontMatter`.
 * The metadata cache catches up with those writes later, so `binding()` answers from what this object
 * wrote itself first.
 */
export class VaultNoteAccess implements NoteAccess {
	readonly path: string;
	private written: Partial<PageBinding> = {};

	constructor(
		private readonly app: App,
		private readonly file: TFile,
	) {
		this.path = file.path;
	}

	async read(): Promise<Omit<ConvertInput, 'nonce'>> {
		return {
			text: await this.app.vault.read(this.file),
			fileBasename: this.file.basename,
			properties: frontmatterOf(this.app, this.file) ?? {},
			resolver: createLinkResolver(this.app, this.file.path),
			pageDefaults: { obsidianLanguage: getLanguage() },
		};
	}

	binding(): PageBinding {
		const cached = bindingOf(this.app, this.file);
		return {
			pageId: this.written.pageId !== undefined ? this.written.pageId : cached.pageId,
			url: this.written.url !== undefined ? this.written.url : cached.url,
		};
	}

	async setPageId(id: string): Promise<void> {
		await this.app.fileManager.processFrontMatter(this.file, (frontmatter: Record<string, unknown>) => {
			frontmatter[FM_PAGE] = id;
		});
		this.written.pageId = id;
	}

	async setUrl(url: string | null): Promise<void> {
		await this.app.fileManager.processFrontMatter(this.file, (frontmatter: Record<string, unknown>) => {
			if (url === null) delete frontmatter[FM_URL];
			else frontmatter[FM_URL] = url;
		});
		this.written.url = url;
	}

	otherNotesWithPage(pageId: string): string[] {
		return this.app.vault
			.getMarkdownFiles()
			.filter((other) => other.path !== this.path && readBinding(frontmatterOf(this.app, other)).pageId === pageId)
			.map((other) => other.path);
	}

	async readAsset(vaultPath: string): Promise<ArrayBuffer> {
		return this.app.vault.readBinary(this.assetFile(vaultPath));
	}

	assetSize(vaultPath: string): number {
		return this.assetFile(vaultPath).stat.size;
	}

	private assetFile(vaultPath: string): TFile {
		const file = this.app.vault.getFileByPath(vaultPath);
		if (!file) throw new Error('Attachment not found');
		return file;
	}
}

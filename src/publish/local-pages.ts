import { pageInfo, type LocalServer } from '../api/local';
import type { PageDetail } from '../api/pages';
import type { PublishDeps, PublishOutcome } from './flow';
import { HubError } from '../api/errors';

export interface Staging {
	pending(): boolean;
	mark(value: boolean): void;
	write(markdown: string): Promise<string>;
	remove(): Promise<void>;
	confirmRecovery(pageId: string | null): Promise<boolean>;
}
export interface LocalPages {
	server: LocalServer;
	staging: Staging;
	page?: PageDetail;
}
const cancelled = { kind: 'cancelled' } as const;

export async function localWithdraw({ server, page }: LocalPages, id: string) {
	if (!page?.online || page.id !== id) return null;
	const result = await server.pageRequest('withdraw', {
		pageId: id,
		expectedPublicationVersion: page.publicationVersion,
	});
	const current = pageInfo(result.page);
	if (current.id !== id || current.online) throw new Error('Unexpected withdrawal');
	return current;
}

// Core requires the source file to exist for /status, even if only looking up the binding.
async function recover(local: LocalPages, deps: PublishDeps) {
	const { server, staging } = local;
	const initial = deps.note.binding().pageId;
	const path = await staging.write('');
	try {
		let recovered: PageDetail | null;
		try {
			recovered = pageInfo((await server.pageRequest(`status?path=${encodeURIComponent(path)}`)).page);
		} catch (error) {
			if (!(error instanceof HubError && error.code === 'PAGE_NOT_BOUND')) throw error;
			recovered = null;
		}
		if (!(await staging.confirmRecovery(recovered?.id ?? null))) return;
		deps.guard?.();
		if (deps.note.binding().pageId !== initial) return;
		if (recovered && recovered.id !== initial) {
			if (initial) await deps.note.setUrl(null);
			await deps.note.setPageId(recovered.id);
		}
		staging.mark(false);
	} finally {
		await staging.remove();
	}
}

export async function publishLocal(
	local: LocalPages,
	deps: PublishDeps,
	title: string,
	render: () => Promise<string>,
): Promise<PublishOutcome> {
	const { note, ui, data } = deps;
	const { server, staging } = local;
	const initial = note.binding().pageId;
	if (staging.pending()) {
		await recover(local, deps);
		return cancelled;
	}
	let id = initial;
	if (id) {
		if (local.page?.id !== id) throw new Error('Page account changed');
		const other = note.otherNotesWithPage(id)[0];
		if (other) {
			const choice = await ui.chooseDuplicate(other);
			if (choice === 'cancel') return cancelled;
			if (choice === 'new') id = null;
		}
		if (id && data.pages[id]?.draftVersion !== local.page.draftVersion && !(await ui.confirmOverwrite()))
			return cancelled;
	}
	const check = () => {
		deps.guard?.();
		if (note.binding().pageId !== initial) throw new Error('Binding changed');
	};
	check();
	const markdown = await render();
	check();
	ui.progress('progress.saving');
	const path = await staging.write(markdown);
	try {
		const scan = await server.pageRequest('scan', { path });
		if (!Array.isArray(scan.files) || scan.files.length) throw new Error('Unexpected local references');
		// Core binds fresh paths to the latest draft. Recheck the version approved before uploading.
		if (id) {
			const latest = await server.findPage(id);
			if (
				!latest ||
				latest.draftVersion !== local.page?.draftVersion ||
				latest.publicationVersion !== local.page.publicationVersion
			) {
				throw new HubError('http', 409, 'PAGE_DRAFT_CONFLICT', 'Page changed');
			}
		}
		check();
		if (!id) staging.mark(true);
		const result = await server.pageRequest('save', {
			path,
			title,
			localCopy: false,
			...(id ? { pageId: id } : {}),
		});
		const saved = pageInfo(result.page);
		check();
		if (id && id !== saved.id) throw new Error('Unexpected binding');
		if (!id) {
			if (initial) await note.setUrl(null);
			await note.setPageId(saved.id);
			staging.mark(false);
		}
		for (const key of ['failed', 'missing', 'skipped', 'uploaded', 'cached']) {
			const entries = result[key];
			if (!Array.isArray(entries) || entries.length) throw new Error('Unexpected local upload');
		}
		data.pages[saved.id] = { draftVersion: saved.draftVersion, publicationVersion: saved.publicationVersion };
		await deps.saveData();
		deps.guard?.();
		if (note.binding().pageId !== saved.id) throw new Error('Binding changed');
		ui.progress('progress.publishing');
		const published = await server.pageRequest('publish', {
			pageId: saved.id,
			expectedDraftVersion: saved.draftVersion,
			expectedPublicationVersion: saved.publicationVersion,
		});
		const page = pageInfo(published.page);
		if (!page.online || !page.publicUrl || page.id !== saved.id) throw new Error('Unexpected publication');
		data.pages[saved.id]!.publicationVersion = page.publicationVersion;
		await deps.saveData();
		if (note.binding().pageId === page.id) await note.setUrl(page.publicUrl);
		return {
			kind: 'published',
			url: page.publicUrl,
			cacheWindowSeconds: typeof published.cacheWindowSeconds === 'number' ? published.cacheWindowSeconds : 0,
		};
	} finally {
		await staging.remove();
	}
}

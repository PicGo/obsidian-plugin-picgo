import { describe, expect, it } from 'vitest';
import { HubError } from '../src/api/errors';
import { MAX_MARKDOWN_BYTES, MAX_UPLOAD_BYTES } from '../src/constants';
import { PublishError, publishNote, withdrawNote } from '../src/publish/flow';
import {
	NETWORK_ERROR,
	createdOk,
	draftOk,
	fail,
	jsonBody,
	makeHarness,
	ok,
	pageDetail,
	testId,
	type Harness,
} from './flow-helpers';

const PUBLISH = 'POST /api/pages/:id/publish';
const PREFLIGHT = 'POST /api/pages/:id/preflight';
const DRAFT = 'PUT /api/pages/:id/draft';
const CREATE = 'POST /api/pages';
const PRESIGN = 'POST /api/upload/private/presign';
const WITHDRAW = 'POST /api/pages/:id/withdraw';

const A_PLACEHOLDER = 'https://picgo-pending.invalid/00000001abcd4000/0';

function bodies(h: Harness, route: string): Record<string, unknown>[] {
	return h.hub.requests(route).map((request) => jsonBody(request));
}

function preflight(draftVersion: number, confirmation: string | null) {
	return ok({ draftVersion, publicationVersion: 0, confirmation, privateAssets: [] });
}

function published(publicUrl: string | null, publicationVersion = 1) {
	return ok({ id: 'x', online: true, publicUrl, publicationVersion, cacheWindowSeconds: 60 });
}

describe('publishNote', () => {
	it('first publish writes picgo-page before creating the page', async () => {
		const h = makeHarness();
		const outcome = await publishNote(h.deps);
		expect(outcome).toEqual({ kind: 'published', url: 'https://p.example/x', cacheWindowSeconds: 60 });
		expect(h.events.indexOf(`setPageId ${testId(2)}`)).toBeGreaterThanOrEqual(0);
		expect(h.events.indexOf(`setPageId ${testId(2)}`)).toBeLessThan(h.events.indexOf(`http ${CREATE}`));
		expect(h.events[0]).toBe('http GET /api/pages?limit=1');
		expect(h.events).toContain('setUrl https://p.example/x');
		expect(h.data.pages[testId(2)]).toEqual({ draftVersion: 2, publicationVersion: 1 });
		expect(bodies(h, CREATE)).toEqual([{ id: testId(2) }]);
	});

	it('uploads only the assets the note references', async () => {
		const h = makeHarness({ note: { files: { 'a.png': 3, 'unused.png': 4 } } });
		await publishNote(h.deps);
		expect(h.note.readAsset.mock.calls).toEqual([['a.png']]);
		expect(h.hub.count(PRESIGN)).toBe(1);
		expect(bodies(h, DRAFT)[0]?.assets).toEqual([{ path: A_PLACEHOLDER, publicId: 'pub1' }]);
	});

	it('reuses cached assets without uploading', async () => {
		const h = makeHarness({
			scripts: { [CREATE]: [ok(pageDetail(testId(2), 1)), ok(pageDetail(testId(2), 2))] },
		});
		await publishNote(h.deps);
		expect(h.hub.count(PRESIGN)).toBe(1);
		expect(Object.values(h.data.assetCache)).toEqual(['pub1']);
		await publishNote(h.deps);
		expect(h.hub.count(PRESIGN)).toBe(1);
		expect(h.hub.count(DRAFT)).toBe(2);
		expect(bodies(h, DRAFT)[1]?.assets).toEqual([{ path: 'https://picgo-pending.invalid/00000004abcd4000/0', publicId: 'pub1' }]);
	});

	it('cancel at confirmation leaves nothing public', async () => {
		const h = makeHarness();
		h.ui.confirmPublish.mockResolvedValue(false);
		await expect(publishNote(h.deps)).resolves.toEqual({ kind: 'cancelled' });
		expect(h.hub.count(PUBLISH)).toBe(0);
		expect(h.hub.count(DRAFT)).toBe(1);
	});

	it('shows the summary from the conversion and preflight', async () => {
		const h = makeHarness({
			note: { url: 'https://bound.example/p', pageId: 'pg', text: '# T\n%%hidden%%\n![[a.png]]\n' },
			scripts: {
				[DRAFT]: [(r) => ok(pageDetail('pg', Number(jsonBody(r).draftVersion) + 1, { publicUrl: 'https://detail.example/p' }))],
				[PREFLIGHT]: [
					ok({
						draftVersion: 2,
						publicationVersion: 0,
						confirmation: 'c',
						privateAssets: [{ publicId: 'p', fileName: 'a.png', affectedPageCount: 1, affectedPages: [] }],
					}),
				],
			},
		});
		await publishNote(h.deps);
		const summary = h.ui.confirmPublish.mock.calls[0]?.[0];
		// The page's own address, never the note's picgo-url (it may belong to the other environment).
		expect(summary?.url).toBe('https://detail.example/p');
		expect(summary?.title).toBe('n');
		expect(summary?.privateAssets).toHaveLength(1);
		expect(summary?.degradations).toEqual({ commentRemoved: 1 });
	});

	it('falls back to the page URL, then null, in the summary', async () => {
		const withUrl = makeHarness({
			scripts: { [DRAFT]: [(r) => ok(pageDetail('x', Number(jsonBody(r).draftVersion) + 1, { publicUrl: 'https://detail.example/p' }))] },
		});
		await publishNote(withUrl.deps);
		expect(withUrl.ui.confirmPublish.mock.calls[0]?.[0].url).toBe('https://detail.example/p');

		const without = makeHarness();
		await publishNote(without.deps);
		expect(without.ui.confirmPublish.mock.calls[0]?.[0].url).toBeNull();
	});

	it('re-preflights and asks again after PAGE_CONFIRMATION_REQUIRED', async () => {
		const h = makeHarness({
			scripts: {
				[PREFLIGHT]: [preflight(2, 'c1'), preflight(3, 'c2')],
				[PUBLISH]: [fail(409, 'PAGE_CONFIRMATION_REQUIRED'), published('https://p.example/x')],
			},
		});
		await expect(publishNote(h.deps)).resolves.toMatchObject({ kind: 'published' });
		expect(h.ui.confirmPublish).toHaveBeenCalledTimes(2);
		expect(h.hub.count(PREFLIGHT)).toBe(2);
		expect(h.hub.count(DRAFT)).toBe(2);
		// the second save uses the version recorded after the first one
		expect(bodies(h, DRAFT).map((b) => b.draftVersion)).toEqual([1, 2]);
		const publishBodies = bodies(h, PUBLISH);
		expect(publishBodies.map((b) => b.confirmation)).toEqual(['c1', 'c2']);
		expect(publishBodies.map((b) => b.draftVersion)).toEqual([2, 3]);
		expect(new Set(publishBodies.map((b) => b.key)).size).toBe(2);
	});

	it('stops asking after two confirmation rounds and throws the last error', async () => {
		const h = makeHarness({ scripts: { [PUBLISH]: [fail(409, 'PAGE_PUBLICATION_CONFLICT')] } });
		await expect(publishNote(h.deps)).rejects.toMatchObject({ code: 'PAGE_PUBLICATION_CONFLICT' });
		expect(h.hub.count(PUBLISH)).toBe(3);
		expect(h.ui.confirmPublish).toHaveBeenCalledTimes(3);
		expect(new Set(bodies(h, PUBLISH).map((b) => b.key)).size).toBe(3);
	});

	it('does not re-confirm when the user cancels the second round', async () => {
		const h = makeHarness({ scripts: { [PUBLISH]: [fail(409, 'PAGE_CONFIRMATION_REQUIRED')] } });
		h.ui.confirmPublish.mockResolvedValueOnce(true).mockResolvedValue(false);
		await expect(publishNote(h.deps)).resolves.toEqual({ kind: 'cancelled' });
		expect(h.hub.count(PUBLISH)).toBe(1);
	});

	it('retries publish with the same key on network errors', async () => {
		const h = makeHarness({ scripts: { [PUBLISH]: [NETWORK_ERROR, published('https://p.example/x')] } });
		await expect(publishNote(h.deps)).resolves.toMatchObject({ kind: 'published' });
		const keys = bodies(h, PUBLISH).map((b) => b.key);
		expect(keys).toHaveLength(2);
		expect(keys[0]).toBe(keys[1]);
	});

	it('gives up after three network failures with the same key', async () => {
		const h = makeHarness({ scripts: { [PUBLISH]: [NETWORK_ERROR] } });
		await expect(publishNote(h.deps)).rejects.toMatchObject({ kind: 'network' });
		const keys = bodies(h, PUBLISH).map((b) => b.key);
		expect(keys).toHaveLength(3);
		expect(new Set(keys).size).toBe(1);
		expect(h.ui.confirmPublish).toHaveBeenCalledTimes(1);
	});

	it('rethrows other publish errors untouched', async () => {
		const h = makeHarness({ scripts: { [PUBLISH]: [fail(403, 'ACCOUNT_FROZEN')] } });
		const error: unknown = await publishNote(h.deps).catch((e: unknown) => e);
		expect(error).toBeInstanceOf(HubError);
		expect(error).toMatchObject({ code: 'ACCOUNT_FROZEN', status: 403 });
		expect(h.hub.count(PUBLISH)).toBe(1);
	});

	it('fails with noPublicUrl when the server returns no link', async () => {
		const h = makeHarness({ scripts: { [PUBLISH]: [published(null)] } });
		await expect(publishNote(h.deps)).rejects.toMatchObject({ key: 'error.noPublicUrl' });
		expect(h.note.setUrl).not.toHaveBeenCalled();
	});

	it('asks before overwriting a page edited elsewhere', async () => {
		const h = makeHarness({
			note: { pageId: 'pg' },
			data: { pages: { pg: { draftVersion: 3, publicationVersion: 0 } } },
			scripts: { [CREATE]: [ok(pageDetail('pg', 5))] },
		});
		h.ui.confirmOverwrite.mockResolvedValue(false);
		await expect(publishNote(h.deps)).resolves.toEqual({ kind: 'cancelled' });
		expect(h.ui.confirmOverwrite).toHaveBeenCalledTimes(1);
		expect(h.hub.count(DRAFT)).toBe(0);
		expect(h.hub.count(PRESIGN)).toBe(0);
	});

	it('saves with the server draft version after the user agrees to overwrite', async () => {
		const h = makeHarness({
			note: { pageId: 'pg' },
			data: { pages: { pg: { draftVersion: 3, publicationVersion: 0 } } },
			scripts: { [CREATE]: [ok(pageDetail('pg', 5))] },
		});
		await publishNote(h.deps);
		expect(bodies(h, DRAFT).map((b) => b.draftVersion)).toEqual([5]);
	});

	it('does not ask on a new device', async () => {
		const h = makeHarness({ note: { pageId: 'pg' }, scripts: { [CREATE]: [ok(pageDetail('pg', 5))] } });
		await publishNote(h.deps);
		expect(h.ui.confirmOverwrite).not.toHaveBeenCalled();
		expect(bodies(h, DRAFT).map((b) => b.draftVersion)).toEqual([5]);
	});

	it('does not ask when the recorded version matches', async () => {
		const h = makeHarness({
			note: { pageId: 'pg' },
			data: { pages: { pg: { draftVersion: 5, publicationVersion: 0 } } },
			scripts: { [CREATE]: [ok(pageDetail('pg', 5))] },
		});
		await publishNote(h.deps);
		expect(h.ui.confirmOverwrite).not.toHaveBeenCalled();
	});

	it('asks only once when the save conflicts at the version the user already agreed to', async () => {
		const h = makeHarness({
			note: { pageId: 'pg' },
			data: { pages: { pg: { draftVersion: 3, publicationVersion: 0 } } },
			scripts: {
				[CREATE]: [ok(pageDetail('pg', 5))],
				[DRAFT]: [fail(409, 'PAGE_DRAFT_CONFLICT', { draftVersion: 5 }), draftOk],
			},
		});
		await expect(publishNote(h.deps)).resolves.toMatchObject({ kind: 'published' });
		expect(h.ui.confirmOverwrite).toHaveBeenCalledTimes(1);
	});

	it('asks again when a newer remote version shows up after the user approved an older one', async () => {
		const h = makeHarness({
			note: { pageId: 'pg' },
			data: { pages: { pg: { draftVersion: 3, publicationVersion: 0 } } },
			scripts: {
				[CREATE]: [ok(pageDetail('pg', 5))],
				[DRAFT]: [fail(409, 'PAGE_DRAFT_CONFLICT', { draftVersion: 7 }), draftOk],
			},
		});
		await expect(publishNote(h.deps)).resolves.toMatchObject({ kind: 'published' });
		expect(h.ui.confirmOverwrite).toHaveBeenCalledTimes(2);
		expect(bodies(h, DRAFT).map((b) => b.draftVersion)).toEqual([5, 7]);
	});

	it('does not overwrite the newer remote version when the user declines the second question', async () => {
		const h = makeHarness({
			note: { pageId: 'pg' },
			data: { pages: { pg: { draftVersion: 3, publicationVersion: 0 } } },
			scripts: {
				[CREATE]: [ok(pageDetail('pg', 5))],
				[DRAFT]: [fail(409, 'PAGE_DRAFT_CONFLICT', { draftVersion: 7 }), draftOk],
			},
		});
		h.ui.confirmOverwrite.mockResolvedValueOnce(true).mockResolvedValue(false);
		await expect(publishNote(h.deps)).resolves.toEqual({ kind: 'cancelled' });
		expect(bodies(h, DRAFT).map((b) => b.draftVersion)).toEqual([5]);
		expect(h.hub.count(PREFLIGHT)).toBe(0);
		expect(h.ui.confirmPublish).not.toHaveBeenCalled();
	});

	it('does not show the dialog or publish when the preflight describes a newer draft than the one just saved', async () => {
		// Saved v2, but the preflight already sees v3 (a Portal edit in between).
		const h = makeHarness({ scripts: { [PREFLIGHT]: [preflight(3, 'c1'), preflight(4, 'c2')] } });
		h.ui.confirmPublish.mockResolvedValue(false);
		h.ui.confirmOverwrite.mockResolvedValue(false);
		await expect(publishNote(h.deps)).resolves.toEqual({ kind: 'cancelled' });
		expect(h.ui.confirmOverwrite).toHaveBeenCalledTimes(1);
		expect(h.ui.confirmPublish).not.toHaveBeenCalled();
		expect(h.hub.count(PUBLISH)).toBe(0);
		expect(bodies(h, DRAFT)).toHaveLength(1);
	});

	it('goes back, saves over the approved newer draft and confirms what was saved', async () => {
		const h = makeHarness({ scripts: { [PREFLIGHT]: [preflight(3, 'c1'), () => preflight(4, 'c2')] } });
		await expect(publishNote(h.deps)).resolves.toMatchObject({ kind: 'published' });
		expect(h.ui.confirmOverwrite).toHaveBeenCalledTimes(1);
		expect(bodies(h, DRAFT).map((b) => b.draftVersion)).toEqual([1, 3]);
		expect(h.ui.confirmPublish).toHaveBeenCalledTimes(1);
		expect(bodies(h, PUBLISH).map((b) => b.draftVersion)).toEqual([4]);
	});

	it('gives up after repeated remote edits between save and preflight', async () => {
		let version = 10;
		// Always far ahead of whatever was just saved.
		const h = makeHarness({ scripts: { [PREFLIGHT]: [() => preflight((version += 100), 'c')] } });
		await expect(publishNote(h.deps)).rejects.toMatchObject({ code: 'PAGE_DRAFT_CONFLICT' });
		expect(h.hub.count(PUBLISH)).toBe(0);
		expect(h.ui.confirmPublish).not.toHaveBeenCalled();
	});

	it('asks at the conflict when no earlier version check happened, and cancels on refusal', async () => {
		const conflict = fail(409, 'PAGE_DRAFT_CONFLICT', { draftVersion: 6 });
		const agree = makeHarness({ note: { pageId: 'pg' }, scripts: { [DRAFT]: [conflict, draftOk] } });
		await expect(publishNote(agree.deps)).resolves.toMatchObject({ kind: 'published' });
		expect(agree.ui.confirmOverwrite).toHaveBeenCalledTimes(1);
		expect(bodies(agree, DRAFT).map((b) => b.draftVersion)).toEqual([1, 6]);

		const refuse = makeHarness({ note: { pageId: 'pg' }, scripts: { [DRAFT]: [conflict] } });
		refuse.ui.confirmOverwrite.mockResolvedValue(false);
		await expect(publishNote(refuse.deps)).resolves.toEqual({ kind: 'cancelled' });
		expect(refuse.hub.count(DRAFT)).toBe(1);
		expect(refuse.hub.count(PREFLIGHT)).toBe(0);
	});

	it('throws a second draft conflict instead of looping', async () => {
		const h = makeHarness({ scripts: { [DRAFT]: [fail(409, 'PAGE_DRAFT_CONFLICT', { draftVersion: 6 })] } });
		await expect(publishNote(h.deps)).rejects.toMatchObject({ code: 'PAGE_DRAFT_CONFLICT' });
		expect(h.hub.count(DRAFT)).toBe(2);
	});

	it('re-uploads assets the server reports unavailable', async () => {
		const h = makeHarness({
			scripts: { [DRAFT]: [fail(409, 'PAGE_ASSET_UNAVAILABLE', { paths: [A_PLACEHOLDER] }), draftOk] },
		});
		await expect(publishNote(h.deps)).resolves.toMatchObject({ kind: 'published' });
		expect(h.hub.count(PRESIGN)).toBe(2);
		expect(bodies(h, DRAFT).map((b) => b.assets)).toEqual([
			[{ path: A_PLACEHOLDER, publicId: 'pub1' }],
			[{ path: A_PLACEHOLDER, publicId: 'pub2' }],
		]);
		expect(Object.values(h.data.assetCache)).toEqual(['pub2']);
	});

	it('throws when the server reports an unavailable path the note does not have', async () => {
		const h = makeHarness({
			scripts: { [DRAFT]: [fail(409, 'PAGE_ASSET_UNAVAILABLE', { paths: [A_PLACEHOLDER, 'https://picgo-pending.invalid/00000001abcd4000/1'] })] },
		});
		await expect(publishNote(h.deps)).rejects.toMatchObject({ code: 'PAGE_ASSET_UNAVAILABLE' });
		expect(h.hub.count(PRESIGN)).toBe(1);
		expect(h.hub.count(DRAFT)).toBe(1);
	});

	it('throws when the unavailable paths are malformed', async () => {
		for (const details of [undefined, { paths: 'x' }, { paths: [1] }, { paths: [] }]) {
			const h = makeHarness({ scripts: { [DRAFT]: [fail(409, 'PAGE_ASSET_UNAVAILABLE', details)] } });
			await expect(publishNote(h.deps)).rejects.toMatchObject({ code: 'PAGE_ASSET_UNAVAILABLE' });
			expect(h.hub.count(DRAFT)).toBe(1);
		}
	});

	it('throws when the retry after re-upload fails again', async () => {
		const h = makeHarness({
			scripts: { [DRAFT]: [fail(409, 'PAGE_ASSET_UNAVAILABLE', { paths: [A_PLACEHOLDER] })] },
		});
		await expect(publishNote(h.deps)).rejects.toMatchObject({ code: 'PAGE_ASSET_UNAVAILABLE' });
		expect(h.hub.count(DRAFT)).toBe(2);
		expect(h.hub.count(PRESIGN)).toBe(2);
	});

	it('keeps already uploaded assets cached when a later upload fails', async () => {
		const h = makeHarness({
			note: { files: { 'a.png': 3, 'b.png': 4 }, text: '![[a.png]]\n![[b.png]]\n' },
			scripts: {
				'POST /api/upload/private/complete': [ok({ publicId: 'x', visibility: 'private', previewUrl: 'u' }), fail(413, 'QUOTA_EXCEEDED')],
			},
		});
		await expect(publishNote(h.deps)).rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' });
		expect(Object.values(h.data.assetCache)).toEqual(['pub1']);
		expect(h.saveData).toHaveBeenCalled();
		expect(h.hub.count(DRAFT)).toBe(0);
	});

	it('reports upload progress', async () => {
		const h = makeHarness({
			note: { files: { 'a.png': 3, 'b.png': 4 }, text: '![[a.png]]\n![[b.png]]\n' },
		});
		await publishNote(h.deps);
		expect(h.ui.progress.mock.calls).toEqual([
			['progress.converting'],
			['progress.uploading', { current: 1, total: 2 }],
			['progress.uploading', { current: 2, total: 2 }],
			['progress.saving'],
			['progress.publishing'],
		]);
	});

	it('offers a new page when the bound page was deleted', async () => {
		const h = makeHarness({
			note: { pageId: 'old', url: 'https://p.example/old' },
			data: { pages: { old: { draftVersion: 2, publicationVersion: 1 } } },
			scripts: { [CREATE]: [fail(409, 'DUPLICATE_ID'), createdOk] },
		});
		await expect(publishNote(h.deps)).resolves.toMatchObject({ kind: 'published' });
		expect(h.ui.confirmRecreate).toHaveBeenCalledTimes(1);
		expect(h.events.indexOf('setUrl null')).toBeGreaterThanOrEqual(0);
		expect(h.events.indexOf('setUrl null')).toBeLessThan(h.events.indexOf(`setPageId ${testId(2)}`));
		expect(bodies(h, CREATE)).toEqual([{ id: 'old' }, { id: testId(2) }]);
		expect(h.data.pages.old).toBeUndefined();
		expect(h.data.pages[testId(2)]).toBeDefined();
	});

	it('cancels when the user declines to recreate', async () => {
		const h = makeHarness({ note: { pageId: 'old' }, scripts: { [CREATE]: [fail(409, 'DUPLICATE_ID')] } });
		h.ui.confirmRecreate.mockResolvedValue(false);
		await expect(publishNote(h.deps)).resolves.toEqual({ kind: 'cancelled' });
		expect(h.hub.count(CREATE)).toBe(1);
		expect(h.note.setPageId).not.toHaveBeenCalled();
	});

	it('throws when the recreated id is rejected as well', async () => {
		const h = makeHarness({ note: { pageId: 'old' }, scripts: { [CREATE]: [fail(409, 'DUPLICATE_ID')] } });
		await expect(publishNote(h.deps)).rejects.toMatchObject({ code: 'DUPLICATE_ID' });
		expect(h.hub.count(CREATE)).toBe(2);
		expect(h.ui.confirmRecreate).toHaveBeenCalledTimes(1);
	});

	it('rethrows other create errors', async () => {
		const h = makeHarness({ scripts: { [CREATE]: [fail(409, 'PAGE_COUNT_LIMIT', { total: 3, limit: 3 })] } });
		await expect(publishNote(h.deps)).rejects.toMatchObject({ code: 'PAGE_COUNT_LIMIT' });
	});

	describe('copied page ids', () => {
		it('asks which note owns a copied page id', async () => {
			const h = makeHarness({ note: { pageId: 'pg', others: ['b.md', 'c.md'] } });
			await publishNote(h.deps);
			expect(h.ui.chooseDuplicate.mock.calls).toEqual([['b.md']]);
			expect(bodies(h, CREATE)).toEqual([{ id: 'pg' }]);
			expect(h.note.setPageId).not.toHaveBeenCalled();
		});

		it('does not ask when no other note uses the page', async () => {
			const h = makeHarness({ note: { pageId: 'pg' } });
			await publishNote(h.deps);
			expect(h.ui.chooseDuplicate).not.toHaveBeenCalled();
		});

		it('gives this note a new page when the user picks new', async () => {
			const h = makeHarness({ note: { pageId: 'pg', url: 'https://p.example/pg', others: ['b.md'] } });
			h.ui.chooseDuplicate.mockResolvedValue('new');
			await publishNote(h.deps);
			expect(bodies(h, CREATE)).toEqual([{ id: testId(2) }]);
			expect(h.events.indexOf('setUrl null')).toBeLessThan(h.events.indexOf(`setPageId ${testId(2)}`));
			expect(h.events.indexOf(`setPageId ${testId(2)}`)).toBeLessThan(h.events.indexOf(`http ${CREATE}`));
		});

		it('cancels before any write when the user cancels', async () => {
			const h = makeHarness({ note: { pageId: 'pg', others: ['b.md'] } });
			h.ui.chooseDuplicate.mockResolvedValue('cancel');
			await expect(publishNote(h.deps)).resolves.toEqual({ kind: 'cancelled' });
			expect(h.hub.count(CREATE)).toBe(0);
			expect(h.note.setPageId).not.toHaveBeenCalled();
		});
	});

	describe('local checks', () => {
		it('rejects oversized notes before any request that writes', async () => {
			const h = makeHarness({ note: { text: 'a'.repeat(MAX_MARKDOWN_BYTES + 1) } });
			const error: unknown = await publishNote(h.deps).catch((e: unknown) => e);
			expect(error).toBeInstanceOf(PublishError);
			expect(error).toMatchObject({ key: 'error.noteTooLarge' });
			expect(h.hub.sent.map((s) => s.route)).toEqual(['GET /api/pages?limit=1']);
			expect(h.note.setPageId).not.toHaveBeenCalled();
		});

		it('measures the body in UTF-8 bytes, not characters', async () => {
			const text = '字'.repeat(Math.floor(MAX_MARKDOWN_BYTES / 3) + 1);
			expect(text.length).toBeLessThan(MAX_MARKDOWN_BYTES);
			const h = makeHarness({ note: { text } });
			await expect(publishNote(h.deps)).rejects.toMatchObject({ key: 'error.noteTooLarge' });
		});

		it('rejects oversized attachments without reading them', async () => {
			const h = makeHarness({ note: { files: { 'a.png': MAX_UPLOAD_BYTES + 1 } } });
			await expect(publishNote(h.deps)).rejects.toMatchObject({
				key: 'error.fileTooLargeLocal',
				vars: { name: 'a.png' },
			});
			expect(h.note.readAsset).not.toHaveBeenCalled();
			expect(h.hub.sent.map((s) => s.route)).toEqual(['GET /api/pages?limit=1']);
			expect(h.note.setPageId).not.toHaveBeenCalled();
		});

		it('wraps conversion failures', async () => {
			let everyPrivateUse = '';
			for (let code = 0xe000; code <= 0xf8ff; code++) everyPrivateUse += String.fromCharCode(code);
			const h = makeHarness({ note: { text: `a %%secret%% ${everyPrivateUse}\n` } });
			const error: unknown = await publishNote(h.deps).catch((e: unknown) => e);
			expect(error).toBeInstanceOf(PublishError);
			expect(error).toMatchObject({ key: 'error.convertFailed' });
			expect(h.hub.sent.map((s) => s.route)).toEqual(['GET /api/pages?limit=1']);
		});

		it('surfaces probe failures before touching the note', async () => {
			const h = makeHarness({
				scripts: { 'GET /api/pages?limit=1': [fail(403, 'FORBIDDEN', undefined, 'Pages are not available for this account')] },
			});
			await expect(publishNote(h.deps)).rejects.toMatchObject({ code: 'FORBIDDEN' });
			expect(h.note.read).not.toHaveBeenCalled();
		});
	});
});

describe('withdrawNote', () => {
	it('reports not-published for notes without a page', async () => {
		const h = makeHarness();
		await expect(withdrawNote(h.deps)).resolves.toBe('not-published');
		expect(h.hub.sent).toHaveLength(0);
	});

	it('reports not-published for offline pages', async () => {
		const h = makeHarness({
			note: { pageId: 'pg' },
			scripts: { 'GET /api/pages/:id': [ok(pageDetail('pg', 2, { online: false }))] },
		});
		await expect(withdrawNote(h.deps)).resolves.toBe('not-published');
		expect(h.hub.count(WITHDRAW)).toBe(0);
	});

	it('reports not-published when the page no longer exists', async () => {
		const h = makeHarness({
			note: { pageId: 'pg' },
			scripts: { 'GET /api/pages/:id': [fail(404, 'NOT_FOUND')] },
		});
		await expect(withdrawNote(h.deps)).resolves.toBe('not-published');
	});

	it('rethrows other lookup errors', async () => {
		const h = makeHarness({ note: { pageId: 'pg' }, scripts: { 'GET /api/pages/:id': [fail(500, 'INTERNAL')] } });
		await expect(withdrawNote(h.deps)).rejects.toMatchObject({ status: 500 });
	});

	it('withdraws, keeps the link and updates the recorded version', async () => {
		const h = makeHarness({
			note: { pageId: 'pg', url: 'https://p.example/pg' },
			data: { pages: { pg: { draftVersion: 2, publicationVersion: 1 } } },
		});
		await expect(withdrawNote(h.deps)).resolves.toBe('withdrawn');
		expect(bodies(h, WITHDRAW)).toEqual([{ key: testId(1), publicationVersion: 1 }]);
		expect(h.data.pages.pg).toEqual({ draftVersion: 2, publicationVersion: 2 });
		expect(h.saveData).toHaveBeenCalled();
		expect(h.note.setUrl).not.toHaveBeenCalled();
		expect(h.note.setPageId).not.toHaveBeenCalled();
	});

	it('does not invent a record for pages this device never saw', async () => {
		const h = makeHarness({ note: { pageId: 'pg' } });
		await expect(withdrawNote(h.deps)).resolves.toBe('withdrawn');
		expect(h.data.pages.pg).toBeUndefined();
	});

	it('retries network errors with the same key, at most twice', async () => {
		const retried = makeHarness({ note: { pageId: 'pg' }, scripts: { [WITHDRAW]: [NETWORK_ERROR, ok({ id: 'pg', online: false, publicUrl: null, publicationVersion: 2 })] } });
		await expect(withdrawNote(retried.deps)).resolves.toBe('withdrawn');
		expect(new Set(bodies(retried, WITHDRAW).map((b) => b.key)).size).toBe(1);
		expect(retried.hub.count(WITHDRAW)).toBe(2);

		const failing = makeHarness({ note: { pageId: 'pg' }, scripts: { [WITHDRAW]: [NETWORK_ERROR] } });
		await expect(withdrawNote(failing.deps)).rejects.toMatchObject({ kind: 'network' });
		expect(failing.hub.count(WITHDRAW)).toBe(3);
		expect(new Set(bodies(failing, WITHDRAW).map((b) => b.key)).size).toBe(1);
	});

	it('reloads the page and retries once with a new key after a publication conflict', async () => {
		const h = makeHarness({
			note: { pageId: 'pg' },
			scripts: {
				'GET /api/pages/:id': [
					ok(pageDetail('pg', 2, { online: true, publicationVersion: 1 })),
					ok(pageDetail('pg', 2, { online: true, publicationVersion: 4 })),
				],
				[WITHDRAW]: [fail(409, 'PAGE_PUBLICATION_CONFLICT'), ok({ id: 'pg', online: false, publicUrl: null, publicationVersion: 5 })],
			},
		});
		await expect(withdrawNote(h.deps)).resolves.toBe('withdrawn');
		const sent = bodies(h, WITHDRAW);
		expect(sent.map((b) => b.publicationVersion)).toEqual([1, 4]);
		expect(new Set(sent.map((b) => b.key)).size).toBe(2);
	});

	it('throws when the retry conflicts again', async () => {
		const h = makeHarness({ note: { pageId: 'pg' }, scripts: { [WITHDRAW]: [fail(409, 'PAGE_PUBLICATION_CONFLICT')] } });
		await expect(withdrawNote(h.deps)).rejects.toMatchObject({ code: 'PAGE_PUBLICATION_CONFLICT' });
		expect(h.hub.count(WITHDRAW)).toBe(2);
	});
});

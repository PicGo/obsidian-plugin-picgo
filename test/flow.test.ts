import { describe, expect, it } from 'vitest';
import { HubError } from '../src/api/errors';
import { MAX_MARKDOWN_BYTES, MAX_UPLOAD_BYTES } from '../src/constants';
import { PublishError, publishNote, withdrawNote } from '../src/publish/flow';
import { sha256Hex } from '../src/publish/hash';
import {
	API,
	NETWORK_ERROR,
	NONCE,
	createdOk,
	draftOk,
	fail,
	jsonBody,
	makeHarness,
	ok,
	pageDetail,
	presigned,
	testId,
	type Harness,
} from './flow-helpers';

const PUBLISH = 'POST /api/pages/:id/publish';
const PROBE = 'GET /api/pages?limit=1';
const GET_PAGE = 'GET /api/pages/:id';
const DRAFT = 'PUT /api/pages/:id/draft';
const CREATE = 'POST /api/pages';
const PRESIGN = 'POST /api/upload/presign';
const COMPLETE = 'POST /api/album-items/complete';
const WITHDRAW = 'POST /api/pages/:id/withdraw';

const A_URL = 'https://m.example/pub1.png';

function bodies(h: Harness, route: string): Record<string, unknown>[] {
	return h.hub.requests(route).map((request) => jsonBody(request));
}

function published(publicUrl: string | null, publicationVersion = 1) {
	return ok({ id: 'x', online: true, publicUrl, publicationVersion, cacheWindowSeconds: 60 });
}

describe('publishNote', () => {
	it('first publish writes picgo-page before creating the page', async () => {
		const h = makeHarness();
		const outcome = await publishNote(h.deps);
		expect(outcome).toEqual({ kind: 'published', url: 'https://p.example/x', cacheWindowSeconds: 60 });
		expect(h.events.indexOf(`setPageId ${testId(1)}`)).toBeGreaterThanOrEqual(0);
		expect(h.events.indexOf(`setPageId ${testId(1)}`)).toBeLessThan(h.events.indexOf(`http ${CREATE}`));
		expect(h.events[0]).toBe('http GET /api/pages?limit=1');
		expect(h.events).toContain('setUrl https://p.example/x');
		expect(h.data.pages[testId(1)]).toEqual({ draftVersion: 2, publicationVersion: 1 });
		expect(bodies(h, CREATE)).toEqual([{ id: testId(1) }]);
	});

	it('uploads only the assets the note references', async () => {
		const h = makeHarness({ note: { files: { 'a.png': 3, 'unused.png': 4 } } });
		await publishNote(h.deps);
		expect(h.note.readAsset.mock.calls).toEqual([['a.png'], ['a.png']]);
		expect(h.hub.count(PRESIGN)).toBe(1);
		expect(bodies(h, DRAFT)[0]?.markdown).toEqual(expect.stringContaining(A_URL));
	});

	it('reuses cached assets without uploading', async () => {
		const h = makeHarness({
			scripts: { [CREATE]: [ok(pageDetail(testId(1), 1)), ok(pageDetail(testId(1), 2))] },
		});
		await publishNote(h.deps);
		expect(h.hub.count(PRESIGN)).toBe(1);
		expect(Object.values(h.data.assetCache)).toEqual([A_URL]);
		await publishNote(h.deps);
		expect(h.hub.count(PRESIGN)).toBe(1);
		expect(h.hub.count(DRAFT)).toBe(2);
		expect(bodies(h, DRAFT)[1]?.markdown).toEqual(expect.stringContaining(A_URL));
	});

	it.each([null, 'pg'])('cancel sends nothing but the probe (and lookup for page %s)', async (pageId) => {
		const h = makeHarness({ note: { pageId } });
		let cancel!: () => void;
		const confirm = new Promise<boolean>((resolve) => { cancel = () => resolve(false); });
		const shown = new Promise<void>((resolve) => {
			h.ui.confirmPublish.mockImplementation(() => {
				resolve();
				return confirm;
			});
		});
		const outcome = publishNote(h.deps);
		try {
			await Promise.race([shown, outcome]);
			expect(h.ui.confirmPublish).toHaveBeenCalledTimes(1);
			const requests = [{ method: 'GET', url: `${API}/api/pages?limit=1`, body: undefined }];
			if (pageId !== null) requests.push({ method: 'GET', url: `${API}/api/pages/${pageId}`, body: undefined });
			expect(h.hub.sent.map(({ request: { method, url, body } }) => ({ method, url, body }))).toEqual(requests);
			expect(h.note.setPageId).not.toHaveBeenCalled();
			expect(h.note.setUrl).not.toHaveBeenCalled();
			expect(h.saveData).not.toHaveBeenCalled();
		} finally {
			cancel();
		}
		await expect(outcome).resolves.toEqual({ kind: 'cancelled' });
		expect(h.hub.sent.map(({ route }) => route)).toEqual(pageId === null ? [PROBE] : [PROBE, GET_PAGE]);
		expect(h.note.setPageId).not.toHaveBeenCalled();
		expect(h.note.setUrl).not.toHaveBeenCalled();
		expect(h.saveData).not.toHaveBeenCalled();
	});

	it('shows the conversion summary and gets the URL from the bound page', async () => {
		const h = makeHarness({
			note: { url: 'https://bound.example/p', pageId: 'pg', text: '# T\n%%hidden%%\n![[a.png]]\n' },
			scripts: { [GET_PAGE]: [ok(pageDetail('pg', 2, { publicUrl: 'https://detail.example/p' }))] },
		});
		await publishNote(h.deps);
		expect(h.ui.confirmPublish.mock.calls[0]?.[0]).toEqual({
			url: 'https://detail.example/p',
			title: 'n',
			uploads: [{ vaultPath: 'a.png', fileName: 'a.png', size: 3 }],
			degradations: { commentRemoved: 1 },
			unpublishedNotes: [],
		});
	});

	it.each([null, 'pg'])('shows no link when no page exists (binding %s)', async (pageId) => {
		const h = makeHarness({
			note: { pageId, url: 'https://old.example/p' },
			scripts: { [GET_PAGE]: [fail(404, 'NOT_FOUND')] },
		});
		await publishNote(h.deps);
		expect(h.ui.confirmPublish.mock.calls[0]?.[0].url).toBeNull();
	});

	it('lists only files that are not cached', async () => {
		const h = makeHarness({
			note: { files: { 'a.png': 3, 'b.png': 4 }, text: '![[a.png]]\n![[b.png]]\n' },
			data: { assetCache: { 'a.png\nh3': A_URL } },
		});
		h.ui.confirmPublish.mockResolvedValue(false);
		await publishNote(h.deps);
		expect(h.ui.confirmPublish.mock.calls[0]?.[0].uploads).toEqual([{ vaultPath: 'b.png', fileName: 'b.png', size: 4 }]);
	});

	it('uploads, replaces and saves https urls', async () => {
		const h = makeHarness();
		await publishNote(h.deps);
		const body = bodies(h, DRAFT)[0];
		expect(body?.markdown).toEqual(expect.stringContaining(A_URL));
		expect(body?.markdown).not.toEqual(expect.stringContaining('picgo-pending.invalid'));
		expect(Object.keys(body ?? {}).sort()).toEqual(['coverUrl', 'draftVersion', 'markdown', 'title']);
	});

	it('uploads each vault path once and replaces all references to same-named files', async () => {
		const h = makeHarness({ note: {
			text: '![[dir1/x.png]]\n![[dir1/x.png]]\n![[dir2/x.png]]\n',
			files: { 'dir1/x.png': 3, 'dir2/x.png': 3 }, // The fake returns the same bytes for equal sizes.
		} });
		h.deps.sha256 = sha256Hex;
		await publishNote(h.deps);
		expect(bodies(h, PRESIGN)).toEqual([
			{ filename: 'x.png', sizeBytes: 3, contentType: 'image/png' },
			{ filename: 'x.png', sizeBytes: 3, contentType: 'image/png' },
		]);
		expect(h.hub.count('PUT /put')).toBe(2);
		expect(h.hub.count(COMPLETE)).toBe(2);
		expect(bodies(h, DRAFT)).toHaveLength(1);
		expect(bodies(h, DRAFT)[0]?.markdown).toBe(
			`---\npicgo-client: obsidian\n---\n![x.png](${A_URL})\n![x.png](${A_URL})\n![x.png](https://m.example/pub2.png)\n`,
		);
	});

	it('includes distinct vault paths for same-named files in the upload summary', async () => {
		const h = makeHarness({ note: {
			text: '![[dir1/x.png]]\n![[dir2/x.png]]\n',
			files: { 'dir1/x.png': 3, 'dir2/x.png': 3 },
		} });
		h.ui.confirmPublish.mockResolvedValue(false);
		await publishNote(h.deps);
		expect(h.ui.confirmPublish.mock.calls[0]?.[0].uploads).toEqual([
			{ vaultPath: 'dir1/x.png', fileName: 'x.png', size: 3 },
			{ vaultPath: 'dir2/x.png', fileName: 'x.png', size: 3 },
		]);
	});

	it('unreplaced placeholder never reaches the server', async () => {
		// The conversion has no asset for index 1, so the run's second placeholder cannot be replaced.
		const h = makeHarness({ note: { text: `![[a.png]]\n\n[missing](https://picgo-pending.invalid/${NONCE}/1)\n` } });
		await expect(publishNote(h.deps)).rejects.toMatchObject({ name: 'PublishError', key: 'error.convertFailed' });
		expect(h.hub.count(DRAFT)).toBe(0);
	});

	it('publishes with exactly key, publicationVersion and draftVersion', async () => {
		const h = makeHarness({ scripts: { [DRAFT]: [ok(pageDetail('x', 4, { publicationVersion: 3 }))] } });
		await publishNote(h.deps);
		expect(bodies(h, PUBLISH)).toEqual([{ key: testId(2), publicationVersion: 3, draftVersion: 4 }]);
	});

	it('retries a publication conflict with a fresh save and key', async () => {
		const h = makeHarness({
			scripts: {
				[DRAFT]: [ok(pageDetail('x', 2)), ok(pageDetail('x', 3, { publicationVersion: 1 }))],
				[PUBLISH]: [fail(409, 'PAGE_PUBLICATION_CONFLICT'), published('https://p.example/x', 2)],
			},
		});
		await expect(publishNote(h.deps)).resolves.toMatchObject({ kind: 'published' });
		expect(h.ui.confirmPublish).toHaveBeenCalledTimes(1);
		expect(bodies(h, DRAFT).map((b) => b.draftVersion)).toEqual([1, 2]);
		expect(bodies(h, PUBLISH)).toEqual([
			{ key: testId(2), publicationVersion: 0, draftVersion: 2 },
			{ key: testId(3), publicationVersion: 1, draftVersion: 3 },
		]);
	});

	it('gives up after two publication conflict retries', async () => {
		const h = makeHarness({ scripts: { [PUBLISH]: [fail(409, 'PAGE_PUBLICATION_CONFLICT')] } });
		await expect(publishNote(h.deps)).rejects.toMatchObject({ code: 'PAGE_PUBLICATION_CONFLICT' });
		expect(h.hub.count(DRAFT)).toBe(3);
		expect(h.hub.count(PUBLISH)).toBe(3);
		expect(h.ui.confirmPublish).toHaveBeenCalledTimes(1);
		expect(new Set(bodies(h, PUBLISH).map((b) => b.key)).size).toBe(3);
	});

	it('same key on network retry', async () => {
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
		expect(h.hub.count(PUBLISH)).toBe(0);
		expect(h.ui.confirmPublish).toHaveBeenCalledTimes(1);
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
		expect(refuse.hub.count(PUBLISH)).toBe(0);
	});

	it('throws a second draft conflict instead of looping', async () => {
		const h = makeHarness({ scripts: { [DRAFT]: [fail(409, 'PAGE_DRAFT_CONFLICT', { draftVersion: 6 })] } });
		await expect(publishNote(h.deps)).rejects.toMatchObject({ code: 'PAGE_DRAFT_CONFLICT' });
		expect(h.hub.count(DRAFT)).toBe(2);
	});

	it('rejects an attachment that changed after the user confirmed', async () => {
		const h = makeHarness();
		h.deps.sha256 = (bytes) => Promise.resolve(String(new Uint8Array(bytes)[0]));
		h.ui.confirmPublish.mockImplementation(() => {
			h.note.readAsset.mockResolvedValueOnce(new Uint8Array([1, 0, 0]).buffer);
			return Promise.resolve(true);
		});
		await expect(publishNote(h.deps)).rejects.toMatchObject({ name: 'PublishError', key: 'error.convertFailed' });
		expect(h.hub.count(PRESIGN)).toBe(0);
		expect(h.hub.count('PUT /put')).toBe(0);
		expect(h.hub.count(DRAFT)).toBe(0);
		expect(h.data.assetCache).toEqual({});
	});

	it('an upload failure stops before saving and keeps finished uploads cached', async () => {
		const h = makeHarness({
			note: { files: { 'a.png': 3, 'b.png': 4 }, text: '![[a.png]]\n![[b.png]]\n' },
			scripts: {
				[PRESIGN]: [presigned(1), () => {
					expect(h.data.assetCache).toEqual({ 'a.png\nh3': A_URL });
					expect(h.saveData).toHaveBeenCalledTimes(1);
					return presigned(2);
				}],
				[COMPLETE]: [ok({ item: { publicId: 'pub1' } }), fail(413, 'QUOTA_EXCEEDED')],
			},
		});
		const persisted: Record<string, string>[] = [];
		h.saveData.mockImplementation(() => {
			persisted.push({ ...h.data.assetCache });
			return Promise.resolve();
		});
		await expect(publishNote(h.deps)).rejects.toMatchObject({ name: 'HubError', status: 413, code: 'QUOTA_EXCEEDED' });
		expect(h.data.assetCache).toEqual({ 'a.png\nh3': A_URL });
		expect(h.saveData).toHaveBeenCalledTimes(1);
		expect(persisted).toEqual([{ 'a.png\nh3': A_URL }]);
		expect(h.hub.sent.map(({ route }) => route)).toEqual([
			PROBE, CREATE, PRESIGN, 'PUT /put', COMPLETE, PRESIGN, 'PUT /put', COMPLETE,
		]);
		expect(bodies(h, COMPLETE)).toEqual([
			{ objectKey: 'k1', publicId: 'pub1', filename: 'a.png' },
			{ objectKey: 'k2', publicId: 'pub2', filename: 'b.png' },
		]);
		expect(h.hub.count(DRAFT)).toBe(0);
		expect(h.hub.count(PUBLISH)).toBe(0);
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
		expect(h.events.indexOf('setUrl null')).toBeLessThan(h.events.indexOf(`setPageId ${testId(1)}`));
		expect(bodies(h, CREATE)).toEqual([{ id: 'old' }, { id: testId(1) }]);
		expect(h.data.pages.old).toBeUndefined();
		expect(h.data.pages[testId(1)]).toBeDefined();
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
			expect(bodies(h, CREATE)).toEqual([{ id: testId(1) }]);
			expect(h.events.indexOf('setUrl null')).toBeLessThan(h.events.indexOf(`setPageId ${testId(1)}`));
			expect(h.events.indexOf(`setPageId ${testId(1)}`)).toBeLessThan(h.events.indexOf(`http ${CREATE}`));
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

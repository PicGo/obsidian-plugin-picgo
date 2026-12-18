import { expect, it, vi } from 'vitest';
import { publishNote, withdrawNote } from '../src/publish/flow';
import { LocalServer } from '../src/api/local';
import { parseUploadRoute } from '../src/upload-mode';
import { jsonBody, makeHarness, pageDetail } from './flow-helpers';

function setup(bound = false) {
	const h = makeHarness({
		note: { text: '---\nprivate: doNotSend\n---\n%%private%% ![[a.png]]', pageId: bound ? 'existing' : null },
	});
	const page = pageDetail(bound ? 'existing' : 'new', 4, {
		online: true,
		publicationVersion: 3,
		publicUrl: 'https://pages.test/p',
	});
	const calls: string[] = [];
	const replies: Record<string, unknown> = {
		list: { items: [page], hasMore: false },
		scan: { files: [] },
		save: { page, failed: [], missing: [], skipped: [], uploaded: [], cached: [] },
		publish: { page, cacheWindowSeconds: 50 },
		withdraw: { page: { ...page, online: false } },
		status: { page },
	};
	const server = new LocalServer(parseUploadRoute(36677)!, '', async (req) => {
		const op = new URL(req.url).pathname.slice(6);
		calls.push(op);
		if (req.body) payloads[op] = jsonBody(req);
		if (!replies[op]) throw new Error('lost response');
		return { status: 200, text: '', json: { success: true, result: replies[op] } };
	});
	const payloads: Record<string, unknown> = {};
	let pending = false;
	const staging = {
		pending: () => pending,
		mark: (value: boolean) => {
			pending = value;
		},
		write: vi.fn(async (_text: string) => '/test/staged.md'),
		remove: vi.fn(async () => {}),
		confirmRecovery: vi.fn(async (_id: string | null) => false),
	};
	const upload = vi.fn(async () => 'https://cdn.test/a.png');
	const local = { server, staging, page: bound ? page : undefined };
	const deps = { ...h.deps, local, upload, cachePrefix: 'local:36677\n' };
	return { ...h, deps, payloads, replies, calls, staging, upload };
}

it('sends only the converted note and approved URLs to local Pages', async () => {
	const h = setup();
	expect(await publishNote(h.deps)).toEqual({
		kind: 'published',
		url: 'https://pages.test/p',
		cacheWindowSeconds: 50,
	});
	expect(h.hub.sent).toEqual([]);
	expect(h.calls).toEqual(['scan', 'save', 'publish']);
	expect(h.payloads.save).toEqual({ path: '/test/staged.md', title: 'n', localCopy: false });
	expect(h.payloads.publish).toEqual({ pageId: 'new', expectedDraftVersion: 4, expectedPublicationVersion: 3 });
	expect(h.noteState.pageId).toBe('new');
	const text = h.staging.write.mock.calls[0]![0];
	expect(text).toContain('https://cdn.test/a.png');
	expect(text).not.toMatch(/private|doNotSend|pending.invalid/);
	expect(h.staging.remove).toHaveBeenCalledOnce();
});
it('uncertain save never creates twice', async () => {
	const h = setup();
	h.replies.save = null;
	await expect(publishNote(h.deps)).rejects.toThrow();
	expect(h.staging.pending()).toBe(true);
	h.staging.confirmRecovery.mockResolvedValue(true);
	await publishNote(h.deps);
	expect(h.calls).toEqual(['scan', 'save', 'status']);
	expect(h.noteState.pageId).toBe('new');
});
it('cancelling does not upload or stage anything', async () => {
	const h = setup();
	h.ui.confirmPublish.mockResolvedValue(false);
	await publishNote(h.deps);
	expect(h.staging.write).not.toHaveBeenCalled();
	expect(h.upload).not.toHaveBeenCalled();
	expect(h.hub.sent).toEqual([]);
});
it('rejects extra local files on scan', async () => {
	const h = setup();
	h.replies.scan = { files: [{ path: 'secret.png' }] };
	await expect(publishNote(h.deps)).rejects.toThrow();
	expect(h.calls).toEqual(['scan']);
	expect(h.staging.remove).toHaveBeenCalledOnce();
});
it('refuses retargeting during confirmation', async () => {
	const h = setup(true);
	h.ui.confirmPublish.mockImplementation(async () => {
		h.noteState.pageId = 'other';
		return true;
	});
	await expect(publishNote(h.deps)).rejects.toThrow();
	expect(h.calls).toEqual([]);
});
it('checks the remote version before upload and updates only the bound ID', async () => {
	const h = setup(true);
	h.ui.confirmOverwrite.mockResolvedValueOnce(false);
	expect(await publishNote(h.deps)).toEqual({ kind: 'cancelled' });
	expect(h.upload).not.toHaveBeenCalled();
	await publishNote(h.deps);
	expect(h.payloads.save).toMatchObject({ pageId: 'existing' });
});
it('withdraws through the same local page account', async () => {
	const h = setup(true);
	expect(await withdrawNote(h.deps)).toBe('withdrawn');
	expect(h.payloads.withdraw).toEqual({ pageId: 'existing', expectedPublicationVersion: 3 });
});
it('uploads locally while publishing through the plugin account', async () => {
	const h = setup();
	await publishNote({ ...h.deps, local: undefined });
	expect(h.upload).toHaveBeenCalledOnce();
	expect(h.hub.count('POST /api/upload/presign')).toBe(0);
	expect(jsonBody(h.hub.requests('PUT /api/pages/:id/draft')[0]!).markdown).toContain('https://cdn.test/a.png');
});
it('recovers a copied note after an uncertain new-page save without overwriting the old page', async () => {
	const h = setup(true);
	h.note.otherNotesWithPage.mockReturnValue(['old.md']);
	h.ui.chooseDuplicate.mockResolvedValue('new');
	h.replies.save = null;
	await expect(publishNote(h.deps)).rejects.toThrow();
	h.replies.status = { page: pageDetail('other') };
	h.staging.confirmRecovery.mockResolvedValue(true);
	await publishNote(h.deps);
	expect(h.noteState.pageId).toBe('other');
	expect(h.staging.pending()).toBe(false);
	expect(h.calls).toEqual(['scan', 'save', 'status']);
});
it('detects changes to the remote draft during attachment upload before save', async () => {
	const h = setup(true);
	h.replies.list = { items: [pageDetail('existing', 7)], hasMore: false };
	await expect(publishNote(h.deps)).rejects.toThrow();
	expect(h.calls).not.toContain('save');
});

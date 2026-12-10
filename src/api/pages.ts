import type { HubClient } from './client';

export interface PageDetail {
	id: string;
	draftVersion: number;
	publicationVersion: number;
	online: boolean;
	publicUrl: string | null;
	draftUrl: string | null;
}

export interface PagePreflight {
	draftVersion: number;
	publicationVersion: number;
	confirmation: string | null;
	privateAssets: {
		publicId: string;
		fileName: string;
		affectedPageCount: number;
		affectedPages: { id: string; title: string }[];
	}[];
}

export interface PagePublishResult {
	id: string;
	online: boolean;
	publicUrl: string | null;
	publicationVersion: number;
	cacheWindowSeconds?: number;
}

export interface DraftInput {
	markdown: string;
	title: string;
	draftVersion: number;
	assets: { path: string; publicId: string }[];
}

interface Envelope<T> {
	data: T;
}

function pagePath(id: string, suffix = ''): string {
	return `/api/pages/${encodeURIComponent(id)}${suffix}`;
}

/** Succeeds when the account may use pages; throws `HubError` otherwise. */
export async function probePages(c: HubClient): Promise<void> {
	await c.request('GET', '/api/pages?limit=1');
}

export async function createPage(c: HubClient, id: string): Promise<PageDetail> {
	return (await c.request<Envelope<PageDetail>>('POST', '/api/pages', { id })).data;
}

export async function getPage(c: HubClient, id: string): Promise<PageDetail> {
	return (await c.request<Envelope<PageDetail>>('GET', pagePath(id))).data;
}

/** The server validates this body strictly, so the fields are listed explicitly. */
export async function saveDraft(c: HubClient, id: string, d: DraftInput): Promise<PageDetail> {
	const body = {
		markdown: d.markdown,
		coverPath: null,
		draftVersion: d.draftVersion,
		title: d.title,
		assets: d.assets.map((asset) => ({ path: asset.path, publicId: asset.publicId })),
		requireCompleteAssets: true,
	};
	return (await c.request<Envelope<PageDetail>>('PUT', pagePath(id, '/draft'), body)).data;
}

export async function preflightPage(c: HubClient, id: string): Promise<PagePreflight> {
	return (await c.request<Envelope<PagePreflight>>('POST', pagePath(id, '/preflight'))).data;
}

export async function publishPage(
	c: HubClient,
	id: string,
	p: { key: string; publicationVersion: number; draftVersion: number; confirmation: string | null },
): Promise<PagePublishResult> {
	const body = {
		key: p.key,
		publicationVersion: p.publicationVersion,
		draftVersion: p.draftVersion,
		confirmation: p.confirmation,
	};
	return (await c.request<Envelope<PagePublishResult>>('POST', pagePath(id, '/publish'), body)).data;
}

export async function withdrawPage(
	c: HubClient,
	id: string,
	p: { key: string; publicationVersion: number },
): Promise<PagePublishResult> {
	const body = { key: p.key, publicationVersion: p.publicationVersion };
	return (await c.request<Envelope<PagePublishResult>>('POST', pagePath(id, '/withdraw'), body)).data;
}

import type { HubClient } from './client';
import { HubError } from './errors';

export interface PageDetail {
	id: string;
	draftVersion: number;
	publicationVersion: number;
	online: boolean;
	publicUrl: string | null;
	draftUrl: string | null;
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
}

interface Envelope<T> {
	data: T;
}

function pagePath(id: string, suffix = ''): string {
	return `/api/pages/${encodeURIComponent(id)}${suffix}`;
}

/** Succeeds when the account may use pages; throws `HubError` otherwise. */
export async function probePages(c: HubClient): Promise<void> {
	const response = await c.request<Envelope<{ publishingEnabled: boolean }>>('GET', '/api/pages?limit=1');
	if (response.data?.publishingEnabled === false) {
		throw new HubError('http', 503, 'PAGE_PUBLISHING_UNAVAILABLE', 'Page publishing is temporarily unavailable');
	}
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
		draftVersion: d.draftVersion,
		title: d.title,
		markdown: d.markdown,
		coverUrl: null,
	};
	return (await c.request<Envelope<PageDetail>>('PUT', pagePath(id, '/draft'), body)).data;
}

export async function publishPage(
	c: HubClient,
	id: string,
	p: { key: string; publicationVersion: number; draftVersion: number },
): Promise<PagePublishResult> {
	const body = {
		key: p.key,
		publicationVersion: p.publicationVersion,
		draftVersion: p.draftVersion,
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

import { Platform, type App, type TFile } from 'obsidian';
import type { UploadFile } from '../api/local';
import { validHttps } from '../api/local';
import { MAX_UPLOAD_BYTES } from '../constants';
import { assetKind, contentTypeFor } from '../convert/media-types';
import { downloadDesktop, downloaded, imageSource } from '../images/network';
import { safeFolder, type ImageOptions } from '../images/options';
import { sha256Hex } from '../publish/hash';
import { assetCacheKey } from '../publish/state';
import { loadDns, loadHttp } from './node-modules';
import type { providers } from './providers';
import type { Session } from './session';

export type Services = Awaited<ReturnType<typeof providers>>;
export function isImage(name: string) {
	return assetKind(name.split('.').pop() ?? '') === 'image';
}
export function localLink(path: string) {
	return path.split('/').map(encodeURIComponent).join('/');
}
export async function saveAttachment(app: App, file: TFile, image: UploadFile) {
	const path = await app.fileManager.getAvailablePathForAttachment(image.fileName, file.path);
	return app.vault.createBinary(path, image.bytes);
}

export async function uploadVaultImage(session: Session, services: Services, file: TFile) {
	if (file.stat.size > MAX_UPLOAD_BYTES || !isImage(file.name)) throw new Error('Invalid file');
	const bytes = await session.app.vault.readBinary(file);
	if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new Error('File too large');
	const digest = await sha256Hex(bytes);
	const key = services.cachePrefix + assetCacheKey(file.path, digest);
	let url = session.data.assetCache[key];
	if (!validHttps(url)) {
		url = await services.upload({ fileName: file.name, bytes, contentType: contentTypeFor(file.extension) });
		services.guard();
		session.data.assetCache[key] = url;
		await session.saveData();
	}
	return { url, digest };
}

export async function fetchImage(url: URL) {
	if (Platform.isDesktop) return downloadDesktop(url, await loadDns(), (await loadHttp()).https);
	// requestUrl follows redirects. On mobile, require CORS and never follow a redirect.
	const response = await window.fetch(url, {
		redirect: 'error',
		credentials: 'omit',
		referrerPolicy: 'no-referrer',
		signal: AbortSignal.timeout(30000),
	});
	if (!response.ok || !response.body) throw new Error('Cannot download');
	const reader = response.body.getReader();
	const chunks: BlobPart[] = [];
	let total = 0;
	for (;;) {
		const { value, done } = await reader.read();
		if (done) break;
		total += value.byteLength;
		if (total > MAX_UPLOAD_BYTES) {
			await reader.cancel();
			throw new Error('Image too large');
		}
		chunks.push(value.slice());
	}
	return downloaded(response.headers.get('content-type') ?? '', await new Blob(chunks).arrayBuffer());
}

const RECENT = 'picgo-relayed-images';
export function knownImages(session: Session) {
	const recent: unknown = session.app.loadLocalStorage(RECENT);
	return new Set([
		...Object.values(session.data.assetCache),
		...(Array.isArray(recent) ? recent.filter(validHttps) : []),
	]);
}
export function rememberImage(session: Session, url: string) {
	const recent: unknown = session.app.loadLocalStorage(RECENT);
	const urls = Array.isArray(recent) ? recent.filter(validHttps) : [];
	session.app.saveLocalStorage(RECENT, [url, ...urls.filter((v) => v !== url)].slice(0, 2000));
}
export function remoteTarget(target: string, options: ImageOptions, known?: Set<string>) {
	if (known?.has(target)) return null;
	const excluded = options.exclude.split(/[,，\s]+/);
	if (known) excluded.push('picgocloud.com');
	return imageSource(target, excluded);
}

export async function temporaryImage(app: App, folder: string, image: UploadFile) {
	if (!safeFolder(folder)) throw new Error('Invalid folder');
	if (!app.vault.getFolderByPath(folder)) await app.vault.createFolder(folder);
	return app.vault.createBinary(`${folder}/${image.fileName}`, image.bytes);
}

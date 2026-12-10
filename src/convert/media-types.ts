import type { AssetKind } from './types';

// Copied from PicGo Hub `packages/shared/src/media.ts` (EXTENSION_TO_MIME_TYPE, media entries only).
const MEDIA: ReadonlyMap<string, readonly [AssetKind, string]> = new Map<string, readonly [AssetKind, string]>([
	['apng', ['image', 'image/apng']],
	['avif', ['image', 'image/avif']],
	['bmp', ['image', 'image/bmp']],
	['gif', ['image', 'image/gif']],
	['heic', ['image', 'image/heic']],
	['heif', ['image', 'image/heif']],
	['ico', ['image', 'image/vnd.microsoft.icon']],
	['jfif', ['image', 'image/jpeg']],
	['jpe', ['image', 'image/jpeg']],
	['jpeg', ['image', 'image/jpeg']],
	['jpg', ['image', 'image/jpeg']],
	['pjp', ['image', 'image/jpeg']],
	['pjpeg', ['image', 'image/jpeg']],
	['png', ['image', 'image/png']],
	['svg', ['image', 'image/svg+xml']],
	['tif', ['image', 'image/tiff']],
	['tiff', ['image', 'image/tiff']],
	['webp', ['image', 'image/webp']],

	['3g2', ['video', 'video/3gpp2']],
	['3gp', ['video', 'video/3gpp']],
	['avi', ['video', 'video/x-msvideo']],
	['m1v', ['video', 'video/mpeg']],
	['m2ts', ['video', 'video/mp2t']],
	['m2v', ['video', 'video/mpeg']],
	['m4v', ['video', 'video/x-m4v']],
	['mkv', ['video', 'video/matroska']],
	['mov', ['video', 'video/quicktime']],
	['mp2t', ['video', 'video/mp2t']],
	['mp4', ['video', 'video/mp4']],
	['mpeg', ['video', 'video/mpeg']],
	['mpg', ['video', 'video/mpeg']],
	['ogv', ['video', 'video/ogg']],
	['qt', ['video', 'video/quicktime']],
	['webm', ['video', 'video/webm']],

	['aac', ['audio', 'audio/aac']],
	['aif', ['audio', 'audio/x-aiff']],
	['aiff', ['audio', 'audio/x-aiff']],
	['flac', ['audio', 'audio/flac']],
	['m3u', ['audio', 'audio/x-mpegurl']],
	['m4a', ['audio', 'audio/mp4']],
	['mp3', ['audio', 'audio/mpeg']],
	['oga', ['audio', 'audio/ogg']],
	['ogg', ['audio', 'audio/ogg']],
	['opus', ['audio', 'audio/opus']],
	['wav', ['audio', 'audio/wav']],
	['weba', ['audio', 'audio/webm']],
]);

/** `null` for anything the page can not embed (pdf, notes, unknown). */
export function assetKind(extension: string): AssetKind | null {
	return MEDIA.get(extension.toLowerCase())?.[0] ?? null;
}

export function contentTypeFor(extension: string): string | null {
	return MEDIA.get(extension.toLowerCase())?.[1] ?? null;
}

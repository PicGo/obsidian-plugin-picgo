import type { ImageFormat } from './references';

export interface ImageOptions extends ImageFormat {
	paste: boolean;
	drop: boolean;
	mixed: boolean;
	network: boolean;
	clipper: boolean;
	trash: boolean;
	exclude: string;
	folder: string;
	temporary: string;
	delay: number;
}

export const OPTIONS_KEY = 'picgo-image-options';
export const DEFAULT_TEMPORARY_FOLDER = 'picgo-temp';
/** Default of earlier versions, kept from the plugin these options came from. Moved to the new default on load. */
const LEGACY_TEMPORARY_FOLDER = 'image-auto-upload-temp';

export function imageOptions(value: unknown): ImageOptions {
	const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
	return {
		paste: v.paste === true,
		drop: v.drop === true,
		mixed: v.mixed === true,
		network: v.network === true,
		clipper: v.clipper === true,
		trash: v.trash === true,
		description: v.description === 'none' || v.description === 'default' ? v.description : 'keep',
		width: typeof v.width === 'number' && Number.isInteger(v.width) && v.width > 0 && v.width <= 9999 ? v.width : 0,
		exclude: typeof v.exclude === 'string' ? v.exclude : '',
		folder: typeof v.folder === 'string' ? v.folder : 'Clippings',
		temporary:
			typeof v.temporary === 'string' && v.temporary !== LEGACY_TEMPORARY_FOLDER ? v.temporary : DEFAULT_TEMPORARY_FOLDER,
		delay:
			typeof v.delay === 'number' && Number.isInteger(v.delay) && v.delay >= 100 && v.delay <= 60000
				? v.delay
				: 1500,
	};
}
export function safeFolder(path: string) {
	return path
		.split('/')
		.every((part) => part.trim() === part && part.length > 0 && !part.startsWith('.') && !/[\\:*?"<>|]/.test(part));
}

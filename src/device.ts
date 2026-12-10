export interface PlatformFlags {
	isIosApp: boolean;
	isAndroidApp: boolean;
	isMacOS: boolean;
	isWin: boolean;
	isLinux: boolean;
	isTablet: boolean;
}

const MAX_DEVICE_NAME_CHARS = 64;

export function defaultDeviceName(p: PlatformFlags): string {
	if (p.isIosApp) return p.isTablet ? 'iPad' : 'iPhone';
	if (p.isAndroidApp) return p.isTablet ? 'Android tablet' : 'Android';
	if (p.isMacOS) return 'Mac';
	if (p.isWin) return 'Windows';
	if (p.isLinux) return 'Linux';
	return 'Device';
}

/**
 * Removes control, format and line/paragraph separator characters, trims, and
 * truncates to 64 code points. Returns `fallback` when nothing is left.
 */
export function normalizeDeviceName(value: string, fallback: string): string {
	const cleaned = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim();
	if (!cleaned) return fallback;
	return Array.from(cleaned).slice(0, MAX_DEVICE_NAME_CHARS).join('');
}

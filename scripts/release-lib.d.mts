export const PLUGIN_ID: string;
export const VERSION_PATTERN: RegExp;
export function isPrerelease(version: string): boolean;
export function checkVersion(version: unknown): string;
export function syncVersion(root: string): { version: string; changed: string[] };
export function checkVersionFiles(root: string, tag: string): void;
export function verifyArchive(archivePath: string, files: string[]): void;
export function packageRelease(tag: string, root: string): { archive: string; files: string[] };

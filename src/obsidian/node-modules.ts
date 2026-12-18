import { Platform } from 'obsidian';
import type { NodeModules } from '../api/core-desktop';
import type { NodeDns, NodeHttp } from '../api/node';

/**
 * The only place that loads Node's built-in modules. Each loader checks `Platform.isDesktop` first, so mobile
 * Obsidian, which has no Node, never requires one; the bundle has no top-level `require` of a built-in either.
 * The modules are typed with the small interfaces in `src/api/node.ts`, not with `@types/node`.
 */
function desktopOnly(): Error {
	return new Error('Needs desktop Obsidian');
}

export async function loadHttp(): Promise<{ http: NodeHttp; https: NodeHttp }> {
	if (!Platform.isDesktop) throw desktopOnly();
	const http = (await import('http')) as unknown as NodeHttp;
	const https = (await import('https')) as unknown as NodeHttp;
	return { http, https };
}

export async function loadDns(): Promise<NodeDns> {
	if (!Platform.isDesktop) throw desktopOnly();
	const dns = (await import('dns/promises')) as unknown as NodeDns;
	return dns;
}

export async function loadCoreModules(): Promise<NodeModules> {
	if (!Platform.isDesktop) throw desktopOnly();
	const childProcess = (await import('child_process')) as unknown as NodeModules['childProcess'];
	const fs = (await import('fs/promises')) as unknown as NodeModules['fs'];
	const os = (await import('os')) as unknown as NodeModules['os'];
	const path = (await import('path')) as unknown as NodeModules['path'];
	const process = (await import('process')) as unknown as NodeModules['process'];
	return { childProcess, fs, os, path, process };
}

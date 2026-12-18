/**
 * The small parts of Node's built-in modules this plugin uses on desktop, typed here instead of with `@types/node`.
 * Nothing in this file is a runtime import: the modules are loaded lazily behind `Platform.isDesktop` in
 * `src/obsidian/node-modules.ts`, so mobile Obsidian, which has no Node, never touches them.
 * `test/node-types.test.ts` checks that the real modules still satisfy these interfaces.
 */

export type NodeHeaders = Record<string, string | string[] | undefined>;

/** A response: the body is read as an async stream of byte chunks. */
export interface NodeIncomingMessage extends AsyncIterable<unknown> {
	readonly statusCode?: number;
	readonly headers: NodeHeaders;
	destroy(): void;
}

export interface NodeClientRequest {
	on(event: 'error', listener: (error: Error) => void): unknown;
	end(body?: string | Uint8Array): unknown;
}

export type NodeLookup = (
	hostname: string,
	options: object,
	callback: (error: Error | null, address: string, family: number) => void,
) => void;

export interface NodeRequestOptions {
	method?: string;
	signal?: AbortSignal;
	agent?: false;
	headers?: Record<string, string>;
	family?: number;
	lookup?: NodeLookup;
}

/** `http` and `https` share this shape. */
export interface NodeHttp {
	request(url: URL, options: NodeRequestOptions, callback: (response: NodeIncomingMessage) => void): NodeClientRequest;
	get(url: URL, options: NodeRequestOptions, callback: (response: NodeIncomingMessage) => void): NodeClientRequest;
}

export interface NodeLookupAddress {
	address: string;
	family: number;
}

export interface NodeDns {
	lookup(hostname: string, options: { all: true }): Promise<NodeLookupAddress[]>;
}

export interface NodeExecFileError extends Error {
	code?: number | string | null;
	killed?: boolean;
}

export interface NodeExecFileOptions {
	env?: Record<string, string | undefined>;
	timeout?: number;
	maxBuffer?: number;
	windowsHide?: boolean;
	shell?: boolean;
	encoding: 'utf8';
}

export interface NodeChildProcess {
	execFile(
		file: string,
		args: readonly string[],
		options: NodeExecFileOptions,
		callback: (error: NodeExecFileError | null, stdout: string, stderr: string) => void,
	): { stdin?: { end(): unknown } | null };
}

export interface NodeFs {
	mkdtemp(prefix: string): Promise<string>;
	writeFile(path: string, data: Uint8Array): Promise<void>;
	rm(path: string, options: { recursive: boolean; force: boolean }): Promise<void>;
}

export interface NodeOs {
	homedir(): string;
	tmpdir(): string;
}

export interface NodePath {
	join(...paths: string[]): string;
	dirname(path: string): string;
}

export interface NodeProcess {
	readonly platform: string;
	readonly env: Record<string, string | undefined>;
}

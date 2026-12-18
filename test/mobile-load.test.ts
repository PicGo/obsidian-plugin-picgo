import { builtinModules } from 'node:module';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import * as vm from 'node:vm';
import { build } from 'esbuild';
import { beforeAll, describe, expect, it } from 'vitest';
import { TOKEN_SECRET_ID } from '../src/constants';
import { LS_REMOTE_ROUTE, LS_UPLOAD_MODE } from '../src/upload-mode';

/**
 * Loads the bundled plugin the way mobile Obsidian does: `require` gives only `obsidian`, with
 * `Platform.isDesktop` false, and throws for Node's built-in modules and Electron, which mobile does not have.
 * Then it starts the plugin, renders the settings tab, and runs every settings control, every command (publish,
 * withdraw, open and copy page links, image upload, download and relay) and every workspace event handler, signed
 * out and signed in, with PicGo Cloud and with a remote PicGo server. The same run on desktop must reach Electron
 * and Node, which shows that the run really goes through those code paths.
 */

const text = '# Note\n\n![](image.png)\n![](https://images.example.com/a.png)\n';
const NODE_ONLY = new Set([...builtinModules, ...builtinModules.map((name) => `node:${name}`), 'electron']);
const nodeOnly = (names: string[]) => [...new Set(names.filter((name) => NODE_ONLY.has(name)))];

type OnCall = (path: string, args: unknown[]) => unknown;

/** Any value: every property is another one, every call returns another one, and it is never a promise. */
function anything(name: string, onCall?: OnCall): unknown {
	return new Proxy(function () {}, {
		get(_target, key) {
			if (key === 'then') return undefined;
			if (key === Symbol.toPrimitive) return () => '';
			if (key === Symbol.iterator) return function* () {};
			if (key === Symbol.asyncIterator) return async function* () {};
			if (key === 'length') return 0;
			if (typeof key === 'symbol') return undefined;
			return anything(`${name}.${key}`, onCall);
		},
		apply(_target, _this, args) {
			const result = onCall?.(name, args);
			return result === undefined ? anything(`${name}()`, onCall) : result;
		},
		construct() {
			return anything(`new ${name}`, onCall) as object;
		},
	});
}

interface Scenario {
	desktop: boolean;
	storage?: Record<string, unknown>;
	secrets?: Record<string, string>;
}

interface Harness {
	required: string[];
	requests: string[];
	opened: string[];
	callbacks: Array<() => unknown>;
	events: Array<(...args: unknown[]) => unknown>;
	commands: Array<Record<string, unknown>>;
	tabs: Array<{ display(): void }>;
}

/** Runs what is handed to `add*` builders at once and keeps `on*` handlers to run later. */
function controls(harness: Harness): OnCall {
	const onCall: OnCall = (path, args) => {
		for (const arg of args) {
			if (typeof arg !== 'function') continue;
			if (/(^|\.)add[A-Z]\w*$/.test(path)) {
				(arg as (control: unknown) => unknown)(anything(`${path}:control`, onCall));
			} else if (/(^|\.)(on[A-Z]?\w*|addEventListener|registerDomEvent)$/.test(path)) {
				harness.callbacks.push(() => (arg as (value: unknown) => unknown)(anything('event', onCall)));
			}
		}
		if (path.endsWith('.getValue')) return path.startsWith('editor') ? text : '';
		return undefined;
	};
	return onCall;
}

function fakeObsidian(harness: Harness, scenario: Scenario) {
	const onCall = controls(harness);
	class Base {
		constructor(..._args: unknown[]) {
			return new Proxy(this, {
				get: (target, key, receiver) =>
					key in target || typeof key === 'symbol'
						? (Reflect.get(target, key, receiver) as unknown)
						: anything(String(key), onCall),
			});
		}
	}
	class Plugin extends Base {
		constructor(
			readonly app: unknown,
			readonly manifest: unknown,
		) {
			super();
		}
		loadData() {
			return Promise.resolve(null);
		}
		saveData() {
			return Promise.resolve();
		}
		addCommand(command: Record<string, unknown>) {
			harness.commands.push(command);
			return command;
		}
		addSettingTab(tab: { display(): void }) {
			harness.tabs.push(tab);
		}
	}
	class PluginSettingTab extends Base {
		containerEl = anything('containerEl', onCall);
		constructor(readonly app: unknown) {
			super();
		}
	}
	/** Opening a dialog renders it at once; its buttons are clicked later like any other control. */
	class Modal extends Base {
		contentEl = anything('contentEl', onCall);
		titleEl = anything('titleEl', onCall);
		modalEl = anything('modalEl', onCall);
		constructor(readonly app: unknown) {
			super();
		}
		open() {
			(this as unknown as { onOpen?: () => void }).onOpen?.();
		}
		close() {
			(this as unknown as { onClose?: () => void }).onClose?.();
		}
	}
	const desktop = scenario.desktop;
	const classes = new Map<string, unknown>();
	const named: Record<string, unknown> = {
		Platform: { isDesktop: desktop, isDesktopApp: desktop, isMobile: !desktop, isMobileApp: !desktop, isIosApp: !desktop },
		Plugin,
		PluginSettingTab,
		Modal,
		getLanguage: () => 'en',
		normalizePath: (path: string) => path,
		requestUrl: (request: { url: string }) => {
			harness.requests.push(request.url);
			return Promise.reject(new Error('offline test'));
		},
		parseYaml: () => ({}),
		getFrontMatterInfo: () => ({ exists: false, frontmatter: '', from: 0, to: 0, contentStart: 0 }),
	};
	return new Proxy(named, {
		get: (target, key) => {
			if (typeof key === 'symbol' || key === '__esModule') return undefined;
			if (key in target) return target[key];
			// Every other export is a class the plugin may construct or test with `instanceof`.
			if (!classes.has(key)) classes.set(key, class extends Base {});
			return classes.get(key);
		},
	});
}

function fakeFile(obsidian: Record<string, unknown>, path: string) {
	const TFile = obsidian.TFile as new () => Record<string, unknown>;
	const file = new TFile();
	const name = path.split('/').pop()!;
	Object.assign(file, {
		path,
		name,
		extension: name.split('.').pop(),
		basename: name.replace(/\.[^.]+$/, ''),
		stat: { size: 8, mtime: 1, ctime: 1 },
	});
	return file;
}

function fakeApp(harness: Harness, scenario: Scenario, obsidian: Record<string, unknown>) {
	const onCall = controls(harness);
	const storage = new Map(Object.entries(scenario.storage ?? {}));
	const secrets = new Map(Object.entries(scenario.secrets ?? {}));
	const note = fakeFile(obsidian, 'note.md');
	const image = fakeFile(obsidian, 'image.png');
	return {
		note,
		image,
		app: anything('app', (path, args) => {
			const last = path.split('.').pop();
			switch (last) {
				case 'loadLocalStorage':
					return storage.get(String(args[0])) ?? null;
				case 'saveLocalStorage':
					storage.set(String(args[0]), args[1]);
					return null;
				case 'getSecret':
					return secrets.get(String(args[0])) ?? null;
				case 'setSecret':
					secrets.set(String(args[0]), String(args[1]));
					return null;
				case 'getActiveFile':
					return note;
				case 'getFileByPath':
				case 'getFirstLinkpathDest':
				case 'getAbstractFileByPath':
					return String(args[0]).endsWith('.png') ? image : note;
				case 'getMarkdownFiles':
					return [note];
				case 'getFiles':
				case 'getAllLoadedFiles':
					return [note, image];
				case 'getFileCache':
					return { frontmatter: { 'picgo-page': 'pg_test', 'picgo-url': 'https://pages.example.com/p' }, embeds: [] };
				case 'read':
				case 'cachedRead':
					return Promise.resolve(text);
				case 'readBinary':
					return Promise.resolve(new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]).buffer);
				case 'on':
					if (typeof args[1] === 'function') harness.events.push(args[1] as (...a: unknown[]) => unknown);
					return {};
				default:
					return onCall(path, args);
			}
		}),
	};
}

let code = '';

beforeAll(async () => {
	const result = await build({
		entryPoints: ['src/main.ts'],
		bundle: true,
		write: false,
		format: 'cjs',
		target: 'es2021',
		platform: 'browser',
		supported: { 'dynamic-import': false },
		external: ['obsidian', 'electron', ...builtinModules],
		logLevel: 'silent',
	});
	code = result.outputFiles[0]!.text;
}, 60000);

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

async function attempt(run: () => unknown) {
	try {
		await run();
	} catch {
		// Stubs cannot satisfy every step; only the modules that get loaded matter here.
	}
}

async function load(scenario: Scenario) {
	const harness: Harness = { required: [], requests: [], opened: [], callbacks: [], events: [], commands: [], tabs: [] };
	const obsidian = fakeObsidian(harness, scenario);
	const require = (name: string) => {
		harness.required.push(name);
		if (name === 'obsidian') return obsidian;
		throw new Error(`Cannot find module '${name}'`);
	};
	const onCall = controls(harness);
	const window = anything('window', (path, args) => {
		if (path === 'window.open') harness.opened.push(String(args[0]));
		return onCall(path, args);
	});
	const element = (name: string) => () => anything(name, onCall);
	const module = { exports: {} as Record<string, unknown> };
	const context = vm.createContext({
		module,
		exports: module.exports,
		require,
		console: { ...console, error: () => {}, warn: () => {} },
		window,
		activeWindow: window,
		document: anything('document', onCall),
		activeDocument: anything('document', onCall),
		navigator: { clipboard: anything('clipboard', onCall), userAgent: 'test' },
		createFragment: (fill?: (fragment: unknown) => void) => {
			const fragment = anything('fragment', onCall);
			fill?.(fragment);
			return fragment;
		},
		createDiv: element('div'),
		createEl: element('el'),
		createSpan: element('span'),
		crypto: globalThis.crypto,
		fetch: (url: unknown) => {
			harness.requests.push(String(url));
			return Promise.reject(new Error('offline test'));
		},
		URL,
		URLSearchParams,
		TextEncoder,
		TextDecoder,
		AbortSignal,
		AbortController,
		Blob,
		Response,
		btoa,
		atob,
		File,
		FormData,
		setTimeout,
		clearTimeout,
		setInterval,
		clearInterval,
		queueMicrotask,
	});
	vm.runInContext(code, context, { filename: 'main.js' });
	const { app, note, image } = fakeApp(harness, scenario, obsidian);
	const PicGoPlugin = module.exports.default as new (app: unknown, manifest: unknown) => { onload(): Promise<void> };
	const plugin = new PicGoPlugin(app, { id: 'picgo', version: '0.0.0', dir: '.obsidian/plugins/picgo' });
	await plugin.onload();
	return { harness, note, image };
}

/** Clicks what the last step showed (newest first: a dialog's main button is added last, after Cancel). */
async function drain(harness: Harness) {
	await settle();
	for (let round = 0; round < 5 && harness.callbacks.length; round++) {
		for (const run of harness.callbacks.splice(0).reverse()) await attempt(run);
		await settle();
	}
}

/**
 * Every command, then every workspace event, then the settings tab, each followed by clicking the dialogs and
 * controls it showed, so one step's dialog never keeps the next step waiting.
 */
async function exercise(scenario: Scenario) {
	const { harness, note, image } = await load(scenario);
	const editor = anything('editor', controls(harness));
	for (const command of harness.commands) {
		for (const key of ['callback', 'checkCallback', 'editorCallback', 'editorCheckCallback'] as const) {
			const run = command[key];
			if (typeof run !== 'function') continue;
			const fn = run as (...args: unknown[]) => unknown;
			await attempt(() => (key === 'checkCallback' || key === 'editorCheckCallback' ? fn(false, editor, { file: note, editor }) : fn(editor, { file: note, editor })));
			await drain(harness);
		}
	}
	for (const handler of harness.events) {
		await attempt(() => handler(anything('menu', controls(harness)), image, 'file-menu'));
		await drain(harness);
	}
	harness.tabs[0]!.display();
	await drain(harness);
	return harness;
}

const signedIn = { [TOKEN_SECRET_ID]: 'pgo_test_token' };
const remote = { [LS_UPLOAD_MODE]: 'app', [LS_REMOTE_ROUTE]: 'https://picgo.example.com/upload' };

describe('mobile Obsidian', () => {
	it('loads the bundle and starts without Node or Electron', async () => {
		const { harness } = await load({ desktop: false });
		expect(nodeOnly(harness.required)).toEqual([]);
		expect(harness.tabs).toHaveLength(1);
		expect(harness.commands.length).toBeGreaterThan(0);
	});

	it('signed out: sign-in opens the browser, and the commands and settings never load Node or Electron', async () => {
		const harness = await exercise({ desktop: false });
		expect(nodeOnly(harness.required)).toEqual([]);
		expect(harness.opened).toEqual(expect.arrayContaining([expect.stringMatching(/^https:\/\/cloud\.picgo\.app\/\?callback=.*source=obsidian/)]));
	});

	it('signed in with PicGo Cloud: upload, pages, withdraw and sign-out go through requestUrl', async () => {
		const harness = await exercise({ desktop: false, secrets: signedIn });
		expect(nodeOnly(harness.required)).toEqual([]);
		expect(harness.requests).toEqual(
			expect.arrayContaining([
				'https://api.picgo.app/api/upload/presign',
				'https://api.picgo.app/api/pages/pg_test',
				'https://api.picgo.app/api/tokens/current',
			]),
		);
		expect(harness.opened).toEqual(expect.arrayContaining(['https://pages.example.com/p', 'https://cloud.picgo.app/pages/pg_test']));
	});

	it('remote PicGo server: images go to the server through requestUrl, never Node HTTP', async () => {
		const harness = await exercise({ desktop: false, storage: remote, secrets: signedIn });
		expect(nodeOnly(harness.required)).toEqual([]);
		expect(harness.requests).toContain('https://picgo.example.com/upload');
		expect(harness.requests).not.toContain('https://api.picgo.app/api/upload/presign');
	});

	it('is a real check: the same run on desktop loads Electron and Node', async () => {
		const harness = await exercise({ desktop: true, storage: remote, secrets: signedIn });
		expect(nodeOnly(harness.required)).toEqual(expect.arrayContaining(['electron', 'http']));
	});
});

/** Every Node built-in and Electron goes through `src/obsidian/node-modules.ts` or the shell in `notices.ts`. */
describe('Node module boundary', () => {
	const files = (dir: string): string[] =>
		readdirSync(dir).flatMap((name) => {
			const path = join(dir, name);
			return statSync(path).isDirectory() ? files(path) : path.endsWith('.ts') ? [path] : [];
		});
	const sources = files('src').filter((path) => !path.endsWith('.d.ts'));
	const specifiers = (text: string) => [
		...[...text.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+'([^']+)'/gm)].map((m) => ({ kind: 'static', name: m[1]! })),
		...[...text.matchAll(/\bimport\(\s*'([^']+)'\s*\)/g)].map((m) => ({ kind: 'dynamic', name: m[1]! })),
		...[...text.matchAll(/\brequire\(\s*'([^']+)'\s*\)/g)].map((m) => ({ kind: 'require', name: m[1]! })),
	];

	it('has no static import, type import or require of a Node module', () => {
		const found = sources.flatMap((path) =>
			specifiers(readFileSync(path, 'utf8'))
				.filter((s) => s.kind !== 'dynamic' && NODE_ONLY.has(s.name))
				.map((s) => `${path}: ${s.name}`),
		);
		expect(found).toEqual([]);
	});

	it('loads Node modules dynamically only behind the desktop checks', () => {
		const found = sources.flatMap((path) =>
			specifiers(readFileSync(path, 'utf8'))
				.filter((s) => s.kind === 'dynamic' && NODE_ONLY.has(s.name))
				.map((s) => `${path.replace(/\\/g, '/')}: ${s.name}`),
		);
		expect(found.sort()).toEqual(
			[
				'src/obsidian/node-modules.ts: child_process',
				'src/obsidian/node-modules.ts: dns/promises',
				'src/obsidian/node-modules.ts: fs/promises',
				'src/obsidian/node-modules.ts: http',
				'src/obsidian/node-modules.ts: https',
				'src/obsidian/node-modules.ts: os',
				'src/obsidian/node-modules.ts: path',
				'src/obsidian/node-modules.ts: process',
				'src/obsidian/notices.ts: electron',
			].sort(),
		);
		// Node's `process` global does not exist on mobile either.
		expect(sources.filter((path) => /(?<![.\w])process\.(env|platform|versions)\b/.test(readFileSync(path, 'utf8')))).toEqual([]);
	});
});

import { describe, expect, it } from 'vitest';
import { checkApp, LocalServer, selectRoutes } from '../src/api/local';
import type { HttpRequest } from '../src/api/transport';
import { imageOptions } from '../src/images/options';
import {
	cachePrefixOf,
	DEFAULT_UPLOAD_ROUTE,
	initialUploadMode,
	insecureRemote,
	parseRemoteRoute,
	uploadModes,
	LS_LEGACY_PORT,
	LS_UPLOAD_ROUTE,
	parseUploadRoute,
	storedCoreSettings,
	storedUploadRoute,
	uploadModeOf,
} from '../src/upload-mode';

const reply = (json: unknown, status = 200) => ({ status, json, text: JSON.stringify(json) });
const alive = reply({ success: true, result: 'alive' });
const file = { fileName: 'a.png', contentType: 'image/png', bytes: new Uint8Array([1]).buffer };

describe('parseUploadRoute', () => {
	it('accepts full routes on this computer and keeps the query', () => {
		expect(parseUploadRoute('http://127.0.0.1:36677/upload?uploader=github&configName=blog')).toEqual({
			port: 36677,
			origin: 'http://127.0.0.1:36677',
			path: '/upload?uploader=github&configName=blog',
			href: 'http://127.0.0.1:36677/upload?uploader=github&configName=blog',
			remote: false,
		});
		expect(parseUploadRoute(' localhost:4000/upload ')?.href).toBe('http://127.0.0.1:4000/upload');
		expect(parseUploadRoute('http://127.0.0.1:4000')?.href).toBe('http://127.0.0.1:4000/upload');
		expect(parseUploadRoute('36678')?.href).toBe('http://127.0.0.1:36678/upload');
		expect(parseUploadRoute(36679)?.href).toBe('http://127.0.0.1:36679/upload');
		expect(parseUploadRoute('http://127.0.0.1/upload')?.port).toBe(80);
	});

	it.each([
		'https://127.0.0.1:36677/upload',
		'http://192.168.1.2:36677/upload',
		'http://example.com/upload',
		'http://user:pw@127.0.0.1:36677/upload',
		'http://127.0.0.1:36677/upload#x',
		'http://127.0.0.1:70000/upload',
		'ftp://127.0.0.1/upload',
		'',
		null,
	])('refuses %s', (value) => {
		expect(parseUploadRoute(value)).toBeNull();
	});
});

describe('stored settings and migration', () => {
	const store = (values: Record<string, unknown>) => (key: string) => values[key];

	it('builds the route from the port older versions stored', () => {
		expect(storedUploadRoute(store({ [LS_LEGACY_PORT]: 36690 })).href).toBe('http://127.0.0.1:36690/upload');
		expect(storedUploadRoute(store({ [LS_LEGACY_PORT]: 'x' })).href).toBe(DEFAULT_UPLOAD_ROUTE);
		expect(storedUploadRoute(store({})).href).toBe(DEFAULT_UPLOAD_ROUTE);
	});

	it('prefers a saved route and ignores a broken one', () => {
		const route = 'http://127.0.0.1:1234/upload?uploader=smms';
		expect(storedUploadRoute(store({ [LS_UPLOAD_ROUTE]: route, [LS_LEGACY_PORT]: 36690 })).href).toBe(route);
		expect(storedUploadRoute(store({ [LS_UPLOAD_ROUTE]: 'http://evil.example/upload', [LS_LEGACY_PORT]: 36690 })).port).toBe(36690);
	});

	it('uses PicGo Cloud until the user chooses; mobile offers the PicGo app as a remote server only', () => {
		expect(uploadModeOf(undefined, true)).toBe('cloud');
		expect(uploadModeOf(null, false)).toBe('cloud');
		expect(uploadModeOf('core', true)).toBe('core');
		expect(uploadModeOf('app', true)).toBe('app');
		expect(uploadModeOf('junk', true)).toBe('cloud');
		expect(uploadModeOf('app', false)).toBe('app');
		expect(uploadModeOf('core', false)).toBe('cloud');
		expect(uploadModes(true)).toEqual(['cloud', 'app', 'core']);
		expect(uploadModes(false)).toEqual(['cloud', 'app']);
	});

	it('keeps desktops that earlier versions set up for the PicGo app there, everyone else on Cloud', () => {
		expect(initialUploadMode(store({}), false)).toBe('cloud');
		expect(initialUploadMode(store({ [LS_LEGACY_PORT]: 36677 }), false)).toBe('app');
		expect(initialUploadMode(store({ [LS_LEGACY_PORT]: 'x' }), false)).toBe('cloud');
		expect(initialUploadMode(store({}), true)).toBe('app');
	});

	it('reads PicGo-Core settings with defaults', () => {
		expect(storedCoreSettings(store({}))).toEqual({ command: 'picgo', config: '' });
		expect(storedCoreSettings(store({ 'picgo-core-command': ' /usr/bin/picgo ', 'picgo-core-config': ' /c.json ' }))).toEqual({
			command: '/usr/bin/picgo',
			config: '/c.json',
		});
	});

	it('keeps the upload cache of earlier versions for the default route only', () => {
		const core = { command: 'picgo', config: '' };
		expect(cachePrefixOf('app', parseUploadRoute(36677)!, core)).toBe('local:36677\n');
		expect(cachePrefixOf('app', parseUploadRoute('127.0.0.1:36677/upload?uploader=github')!, core)).toBe(
			'local:http://127.0.0.1:36677/upload?uploader=github\n',
		);
		expect(cachePrefixOf('core', parseUploadRoute(36677)!, { command: 'picgo', config: '/a.json' })).toBe('core:/a.json\n');
		expect(cachePrefixOf('cloud', parseUploadRoute(36677)!, core)).toBe('');
	});

	it('moves the temporary folder of earlier versions to picgo-temp', () => {
		expect(imageOptions({}).temporary).toBe('picgo-temp');
		expect(imageOptions({ temporary: 'image-auto-upload-temp' }).temporary).toBe('picgo-temp');
		expect(imageOptions({ temporary: 'my-temp' }).temporary).toBe('my-temp');
	});
});

describe('selectRoutes by upload mode', () => {
	const offline = new LocalServer(parseUploadRoute(36677)!, '', async () => reply({}));

	it('Cloud mode never touches the PicGo app', async () => {
		let called = false;
		const server = new LocalServer(parseUploadRoute(36677)!, '', async () => {
			called = true;
			return alive;
		});
		expect(await selectRoutes('cloud', server, true, null)).toEqual({ upload: 'cloud', pages: 'cloud' });
		expect(await selectRoutes('cloud', server, false)).toEqual({ upload: null, pages: null, reason: 'signin' });
		expect(called).toBe(false);
	});

	it('PicGo-Core uploads images; pages need the Cloud account', async () => {
		expect(await selectRoutes('core', null, true, null)).toEqual({ upload: 'core', pages: 'cloud' });
		expect(await selectRoutes('core', null, false, null)).toEqual({ upload: 'core', pages: null, reason: 'signin' });
		expect(await selectRoutes('core', null, false)).toEqual({ upload: 'core', pages: null });
	});

	it('an offline PicGo app refuses image uploads but lets a page go to Cloud', async () => {
		expect(await selectRoutes('app', offline, true)).toEqual({ upload: null, pages: null, reason: 'offline' });
		expect(await selectRoutes('app', offline, true, null)).toEqual({ upload: 'cloud', pages: 'cloud', reason: 'offline' });
		expect(await selectRoutes('app', offline, false, null)).toEqual({ upload: null, pages: null, reason: 'offline' });
	});

	it('uploads to the configured route, query included, and checks the secret there', async () => {
		const seen: HttpRequest[] = [];
		const server = new LocalServer(parseUploadRoute('http://localhost:36680/upload?uploader=github')!, 's', async (req) => {
			seen.push(req);
			if (req.url.endsWith('/heartbeat')) return alive;
			if (req.method === 'GET') return reply({}, 404);
			return reply({ success: true, result: ['https://e.org/a.png'] });
		});
		expect(await selectRoutes('app', server, false)).toEqual({ upload: 'local', pages: null });
		expect(await server.upload(file)).toBe('https://e.org/a.png');
		expect(seen.map((r) => `${r.method} ${r.url}`)).toEqual([
			'POST http://127.0.0.1:36680/heartbeat',
			'GET http://127.0.0.1:36680/upload?uploader=github',
			'POST http://127.0.0.1:36680/upload?uploader=github',
		]);
		expect(seen[2]!.headers).toEqual({ 'X-PicGo-Secret': 's' });
	});
});

describe('remote server mode', () => {
	it('accepts http and https addresses of other computers and keeps the query', () => {
		expect(parseRemoteRoute('https://picgo.example.com/upload?uploader=github')).toEqual({
			port: 443,
			origin: 'https://picgo.example.com',
			path: '/upload?uploader=github',
			href: 'https://picgo.example.com/upload?uploader=github',
			remote: true,
		});
		expect(parseRemoteRoute('192.168.1.20:36677')?.href).toBe('http://192.168.1.20:36677/upload');
		expect(insecureRemote(parseRemoteRoute('http://192.168.1.20:36677/upload')!)).toBe(true);
		expect(insecureRemote(parseRemoteRoute('https://picgo.example.com/upload')!)).toBe(false);
	});

	it.each(['http://127.0.0.1:36677/upload', 'localhost:36677', 'http://[::1]:1/upload', 'ftp://e.org/upload', 'https://u:p@e.org/upload', 'https://e.org/upload#x', '', 3])(
		'refuses %s',
		(value) => {
			expect(parseRemoteRoute(value)).toBeNull();
		},
	);

	it('sends only the upload, as multipart form data with the secret, and never probes or asks for pages', async () => {
		const seen: HttpRequest[] = [];
		const server = new LocalServer(parseRemoteRoute('https://picgo.example.com/api/upload?uploader=github')!, 'top', async (req) => {
			seen.push(req);
			return reply({ success: true, result: ['https://img.example.com/a.png'] });
		});
		expect(await selectRoutes('app', server, false)).toEqual({ upload: 'remote', pages: null });
		expect(await selectRoutes('app', server, true, null)).toEqual({ upload: 'remote', pages: 'cloud' });
		expect(await selectRoutes('app', server, false, null)).toEqual({ upload: 'remote', pages: null, reason: 'signin' });
		expect(seen).toEqual([]);
		expect(await server.upload(file)).toBe('https://img.example.com/a.png');
		expect(seen.map((r) => `${r.method} ${r.url}`)).toEqual(['POST https://picgo.example.com/api/upload?uploader=github']);
		expect(seen[0]!.headers).toEqual({ 'X-PicGo-Secret': 'top' });
		expect(seen[0]!.contentType).toMatch(/^multipart\/form-data; boundary=/);
		const form = await new Response(seen[0]!.body, { headers: { 'Content-Type': seen[0]!.contentType! } }).formData();
		expect((form.get('files') as File).name).toBe('a.png');
		await expect(server.alive()).resolves.toBe(false);
		await expect(server.pageRequest('list')).rejects.toThrow();
		expect(seen).toHaveLength(1);
	});

	it('refuses image uploads in the PicGo app mode without a server, but lets a page go to Cloud', async () => {
		expect(await selectRoutes('app', null, true)).toEqual({ upload: null, pages: null, reason: 'noServer' });
		expect(await selectRoutes('app', null, true, null)).toEqual({ upload: null, pages: 'cloud', reason: 'noServer' });
	});

	it('uses its own upload cache', () => {
		expect(cachePrefixOf('app', parseRemoteRoute('https://e.org/upload')!, { command: 'picgo', config: '' })).toBe('remote:https://e.org/upload\n');
	});
});

describe('Check connection of the PicGo app', () => {
	const route = parseUploadRoute(36677)!;
	const server = (respond: (req: HttpRequest) => ReturnType<typeof reply>) => new LocalServer(route, 's', async (req) => respond(req));

	it.each([true, false])('reports an offline app, never the Cloud fallback (signed in: %s)', async (signedIn) => {
		const offline = server(() => reply({}));
		expect(await checkApp(offline, signedIn)).toEqual({ connected: false, reason: 'offline' });
	});

	it('reports a refused secret', async () => {
		const refused = server((req) => (req.url.endsWith('/heartbeat') ? alive : reply({ success: false }, 401)));
		expect(await checkApp(refused, true)).toEqual({ connected: false, reason: 'secret' });
	});

	it('reports a secret refused only by the page routes', async () => {
		const pagesRefused = server((req) =>
			req.url.endsWith('/heartbeat') ? alive : req.url.includes('/page/') ? reply({ success: false }, 401) : reply({}, 404),
		);
		expect(await checkApp(pagesRefused, true)).toEqual({ connected: false, reason: 'secret' });
	});

	it('shows the app for uploads and pages when it answers', async () => {
		const up = server((req) =>
			req.url.endsWith('/heartbeat') ? alive : req.url.includes('/page/') ? reply({ success: true, result: { items: [], hasMore: false } }) : reply({}, 404),
		);
		expect(await checkApp(up, false)).toEqual({ connected: true, routes: { upload: 'local', pages: 'local', page: undefined } });
	});

	it('keeps uploads on the app when pages need the plugin account', async () => {
		const noLogin = server((req) =>
			req.url.endsWith('/heartbeat') ? alive : req.url.includes('/page/') ? reply({ code: 'PAGE_LOGIN_REQUIRED' }, 401) : reply({}, 404),
		);
		expect(await checkApp(noLogin, true)).toEqual({ connected: true, routes: { upload: 'local', pages: 'cloud', reason: 'login' } });
		expect(await checkApp(noLogin, false)).toEqual({ connected: true, routes: { upload: 'local', pages: null, reason: 'login' } });
	});

	it('treats a missing server as not connected', async () => {
		expect(await checkApp(null, true)).toEqual({ connected: false, reason: 'offline' });
	});
});

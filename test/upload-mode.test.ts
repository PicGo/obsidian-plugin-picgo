import { describe, expect, it } from 'vitest';
import { LocalServer, selectRoutes } from '../src/api/local';
import type { HttpRequest } from '../src/api/transport';
import { imageOptions } from '../src/images/options';
import {
	cachePrefixOf,
	DEFAULT_UPLOAD_ROUTE,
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

	it('keeps desktops on the PicGo app until they choose, and mobile on Cloud', () => {
		expect(uploadModeOf(undefined, true)).toBe('app');
		expect(uploadModeOf('core', true)).toBe('core');
		expect(uploadModeOf('cloud', true)).toBe('cloud');
		expect(uploadModeOf('junk', true)).toBe('app');
		expect(uploadModeOf('app', false)).toBe('cloud');
		expect(uploadModeOf('core', false)).toBe('cloud');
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
		expect(await selectRoutes('core', null, false)).toMatchObject({ upload: 'core' });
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

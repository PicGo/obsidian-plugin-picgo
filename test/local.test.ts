import { expect, it } from 'vitest';
import * as http from 'node:http';
import { LocalServer, selectRoutes } from '../src/api/local';
import { desktopTransport } from '../src/api/desktop';
import type { HttpRequest, Transport } from '../src/api/transport';
import { parseUploadRoute } from '../src/upload-mode';

const at = (port: number | string) => parseUploadRoute(port)!;

const reply = (json: unknown, status = 200) => ({ status, json, text: JSON.stringify(json) });
const alive = reply({ success: true, result: 'alive' });
const file = { fileName: '图.png', contentType: 'image/png', bytes: new Uint8Array([0, 255, 13, 10]).buffer };

it.each([404, 401, 403])('local upload, cloud pages when Pages returns %i', async (status) => {
	const local = new LocalServer(at(36677), '', async (r) =>
		r.url.endsWith('/heartbeat') ? alive : reply({ code: 'PAGE_LOGIN_REQUIRED' }, status),
	);
	expect(await selectRoutes('app', local, true, null)).toMatchObject({ upload: 'local', pages: 'cloud' });
});
it('no local access without a server or with a missing service', async () => {
	expect(await selectRoutes('app', null, true, null)).toMatchObject({ upload: null, pages: 'cloud', reason: 'noServer' });
	const offline = new LocalServer(at(36677), '', async () => reply({}));
	expect(await selectRoutes('app', offline, false, null)).toMatchObject({ upload: null, pages: null, reason: 'offline' });
});
it('server secret failure disqualifies both services', async () => {
	const local = new LocalServer(at(36677), 'wrong', async (r) =>
		r.url.endsWith('/heartbeat') ? alive : reply({ success: false }, 401),
	);
	expect(await selectRoutes('app', local, true, null)).toMatchObject({ upload: 'cloud', pages: 'cloud' });
});
it('checks the server secret before transferring any image bytes', async () => {
	const methods: string[] = [];
	const server = new LocalServer(at(36677), 'wrong', async (request) => {
		methods.push(`${request.method} ${new URL(request.url).pathname}`);
		return request.url.endsWith('/heartbeat') ? alive : reply({ success: false }, 401);
	});
	expect(await selectRoutes('app', server, true)).toMatchObject({ upload: null, reason: 'secret' });
	expect(methods).toEqual(['POST /heartbeat', 'GET /upload']);
});
it('only routes a bound page to a matching account', async () => {
	const local = new LocalServer(at(36677), '', async (r) =>
		r.url.endsWith('/heartbeat') ? alive : reply({ success: true, result: { items: [], hasMore: false } }),
	);
	expect((await selectRoutes('app', local, false, null)).pages).toBe('local');
	expect((await selectRoutes('app', local, true, 'other')).pages).toBe('cloud');
});
it('sends one multipart file to the chosen port and never the Hub headers', async () => {
	const requests: HttpRequest[] = [];
	const send: Transport = async (req) => {
		requests.push(req);
		return reply({ success: true, result: ['https://e.org/a.png'] });
	};
	const local = new LocalServer(at(36678), 'abc', send);
	expect(await local.upload(file)).toBe('https://e.org/a.png');
	const req = requests[0]!;
	expect(req.url).toBe('http://127.0.0.1:36678/upload');
	expect(req.headers).toEqual({ 'X-PicGo-Secret': 'abc' });
	const form = await new Response(req.body, { headers: { 'Content-Type': req.contentType! } }).formData();
	const sent = form.get('files') as File;
	expect(sent.name).toBe('图.png');
	expect(new Uint8Array(await sent.arrayBuffer())).toEqual(new Uint8Array(file.bytes));
});
it.each(['http://e.org/x', 'https://evil@e.org/x', 'javascript:alert(1)'])(
	'rejects invalid uploaded URL %s',
	async (url) => {
		const local = new LocalServer(at(36677), '', async () => reply({ success: true, result: [url] }));
		await expect(local.upload(file)).rejects.toThrow();
	},
);
it('never follows a redirect, including to another loopback port', async () => {
	const seen: string[] = [];
	const server = http.createServer((req, res) => {
		seen.push(req.url!);
		res.writeHead(307, { location: '/other' }).end();
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	try {
		const addr = server.address();
		if (!addr || typeof addr === 'string') throw new Error('No port');
		await expect(new LocalServer(at(addr.port), 'test', desktopTransport(http)).upload(file)).rejects.toThrow();
		expect(seen).toEqual(['/upload']);
	} finally {
		server.close();
	}
});

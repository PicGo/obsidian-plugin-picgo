import * as ipaddr from 'ipaddr.js';
import { validHttps } from '../api/local';
import { MAX_UPLOAD_BYTES } from '../constants';
import { readLimited } from '../api/desktop';
import type { NodeDns, NodeHttp, NodeIncomingMessage } from '../api/node';

export function publicAddress(ip: string) {
	return ipaddr.isValid(ip) && ipaddr.parse(ip).range() === 'unicast';
}

export function imageSource(target: string, excluded: string[]) {
	if (!validHttps(target)) return null;
	const url = new URL(target);
	const host = url.hostname.toLowerCase().replace(/\.$/, '');
	if (url.port || !host.includes('.') || ipaddr.isValid(host) || host.includes(':')) return null;
	for (const entry of ['local', 'localhost', 'internal', 'home.arpa', ...excluded]) {
		const domain = entry
			.trim()
			.toLowerCase()
			.replace(/^\*?\./, '');
		if (host === domain || host.endsWith(`.${domain}`)) return null;
	}
	return url;
}

export function imageExtension(type: string, bytes: Uint8Array): string | null {
	const prefix = String.fromCharCode(...bytes.subarray(0, 16));
	switch (type.split(';')[0]?.trim().toLowerCase()) {
		case 'image/png':
			return prefix.startsWith('\x89PNG\r\n\x1a\n') ? 'png' : null;
		case 'image/jpeg':
			return prefix.startsWith('\xff\xd8\xff') ? 'jpg' : null;
		case 'image/gif':
			return /^GIF8[79]a/.test(prefix) ? 'gif' : null;
		case 'image/bmp':
			return prefix.startsWith('BM') ? 'bmp' : null;
		case 'image/webp':
			return prefix.startsWith('RIFF') && prefix.slice(8, 12) === 'WEBP' ? 'webp' : null;
		case 'image/avif':
			return /^ftypavi[fs]/.test(prefix.slice(4)) ? 'avif' : null;
		default:
			return null;
	}
}

export function downloaded(type: string, bytes: ArrayBuffer) {
	const ext = imageExtension(type, new Uint8Array(bytes));
	if (!ext || bytes.byteLength > MAX_UPLOAD_BYTES) throw new Error('Invalid image');
	return { fileName: `image-${crypto.randomUUID()}.${ext}`, contentType: type.split(';')[0]!, bytes };
}

// Pin the validated address. No second lookup, redirect, proxy, cookie jar or credential headers.
export async function downloadDesktop(url: URL, dns: NodeDns, https: NodeHttp) {
	const addresses = await dns.lookup(url.hostname, { all: true });
	const address = addresses[0];
	if (!address || !addresses.every((a) => publicAddress(a.address))) throw new Error('Unsafe image source');
	const response = await new Promise<NodeIncomingMessage>((resolve, reject) => {
		const request = https.get(
			url,
			{
				agent: false,
				signal: AbortSignal.timeout(30000),
				family: address.family,
				lookup: (_name, _options, cb) => cb(null, address.address, address.family),
			},
			resolve,
		);
		request.on('error', reject);
	});
	if (response.statusCode !== 200) {
		response.destroy();
		throw new Error('Download failed');
	}
	const type = response.headers['content-type'];
	return downloaded(typeof type === 'string' ? type : '', await readLimited(response, MAX_UPLOAD_BYTES));
}

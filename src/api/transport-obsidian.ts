import { requestUrl } from 'obsidian';
import type { HttpRequest, HttpResponse, Transport } from './transport';

/** The only place that talks to the network: Obsidian's `requestUrl` (works on mobile, no CORS). */
export const obsidianTransport: Transport = async (request: HttpRequest): Promise<HttpResponse> => {
	const response = await requestUrl({
		url: request.url,
		method: request.method,
		headers: request.headers,
		body: request.body,
		contentType: request.contentType,
		throw: false,
	});
	// Do not read `response.json`: it throws when the body is not JSON.
	let json: unknown = null;
	try {
		json = JSON.parse(response.text);
	} catch {
		json = null;
	}
	return { status: response.status, text: response.text, json };
};

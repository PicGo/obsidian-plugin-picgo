export interface HttpRequest {
	url: string;
	method: 'GET' | 'POST' | 'PUT' | 'DELETE';
	headers: Record<string, string>;
	body?: string | ArrayBuffer;
	contentType?: string;
}

/** `json` is null when the body is not valid JSON. */
export interface HttpResponse {
	status: number;
	text: string;
	json: unknown;
}

/** Performs one HTTP request. Rejects on network failure; HTTP error statuses resolve normally. */
export type Transport = (request: HttpRequest) => Promise<HttpResponse>;

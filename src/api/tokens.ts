import { PLUGIN_CLIENT } from '../constants';
import type { HubClient } from './client';
import { HubError } from './errors';

/** `deviceName` must already be normalized by the caller. */
export async function exchangeCode(
	client: HubClient,
	input: { code: string; verifier: string; deviceName: string },
): Promise<string> {
	const json = await client.request<{ token?: unknown }>(
		'POST',
		'/api/tokens/exchange',
		{ code: input.code, verifier: input.verifier, client: PLUGIN_CLIENT, deviceName: input.deviceName },
		{ auth: false },
	);
	const token = json.token;
	if (typeof token !== 'string' || token === '') throw new HubError('http', 200, null, 'Invalid token response');
	return token;
}

export async function revokeCurrentToken(client: HubClient): Promise<void> {
	await client.request('DELETE', '/api/tokens/current');
}

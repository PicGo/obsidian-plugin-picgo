export type EnvironmentId = 'production' | 'staging';

export interface Environment {
	id: EnvironmentId;
	portalOrigin: string;
	apiOrigin: string;
}

const ENVIRONMENTS: Record<EnvironmentId, Environment> = {
	production: {
		id: 'production',
		portalOrigin: 'https://cloud.picgo.app',
		apiOrigin: 'https://api.picgo.app',
	},
	staging: {
		id: 'staging',
		portalOrigin: 'https://dev-cloud.picgo.app',
		apiOrigin: 'https://dev-api.picgo.app',
	},
};

/** Unknown values fall back to production. */
export function getEnvironment(id: unknown): Environment {
	return id === 'staging' ? ENVIRONMENTS.staging : ENVIRONMENTS.production;
}

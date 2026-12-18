import * as childProcess from 'node:child_process';
import * as dns from 'node:dns/promises';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import * as https from 'node:https';
import * as os from 'node:os';
import * as path from 'node:path';
import process from 'node:process';
import { describe, expect, it } from 'vitest';
import type { NodeModules } from '../src/api/core-desktop';
import type { NodeDns, NodeHttp } from '../src/api/node';

/** `src/api/node.ts` types Node's modules by hand; `tsc` checks here that the real modules still fit. */
describe('Node module interfaces', () => {
	it('are satisfied by the real modules', () => {
		const network: { http: NodeHttp; https: NodeHttp; dns: NodeDns } = { http, https, dns };
		const core: NodeModules = { childProcess, fs, os, path, process };
		expect(Object.values({ ...network, ...core }).every((module) => typeof module === 'object')).toBe(true);
	});
});

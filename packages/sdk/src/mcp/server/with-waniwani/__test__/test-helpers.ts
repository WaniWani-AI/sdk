/**
 * Shared fakes for the `withWaniwani` tests. Not a `.test.ts` file, so bun does
 * not collect it as a suite.
 */

import type { TrackInput } from "@waniwani/core/tracking/@types";
import { z } from "zod";
import type { withWaniwani } from "../index.js";

/**
 * A tracker that records every event instead of sending it.
 *
 * `apiKey` is left unset, which is the no-key path; pass one to exercise the
 * hosted branches (widget tokens, funnel sync).
 */
export function mockClient(apiKey?: string) {
	const tracked: TrackInput[] = [];
	let flushed = 0;
	return {
		client: {
			track: async (event: TrackInput) => {
				tracked.push(event);
				return { eventId: `evt_mock_${tracked.length}` };
			},
			identify: async () => ({ eventId: "evt_mock_identify" }),
			flush: async () => {
				flushed += 1;
			},
			kb: {
				ingest: async () => ({
					ingested: 0,
					errors: [],
					chunksIngested: 0,
					filesProcessed: 0,
				}),
				search: async () => [],
				sources: async () => [],
			},
			_config: {
				apiUrl: "https://test.waniwani.ai",
				apiKey,
				tracking: {
					endpointPath: "/api/mcp/events/v2/batch",
					flushIntervalMs: 1000,
					maxBatchSize: 20,
					maxBufferSize: 1000,
					maxRetries: 3,
					retryBaseDelayMs: 200,
					retryMaxDelayMs: 2000,
					shutdownTimeoutMs: 2000,
				},
			},
		},
		tracked,
		flushCount: () => flushed,
	};
}

export type Handler = (input: unknown, extra: unknown) => Promise<unknown>;
export type ToolConfig = Record<string, unknown>;
export type RegisteredEntry = {
	inputSchema?: unknown;
	handler: Handler;
	_meta?: Record<string, unknown>;
};
export type RegisterToolArgs = [string, ToolConfig, Handler];

/**
 * A server that mirrors the MCP SDK's `_registeredTools` storage
 * (name → `{ inputSchema, handler, _meta }`), including the SDK's
 * normalization of a raw shape into a Zod object on the way in.
 *
 * `configs` keeps the config object each tool was registered with, which is how
 * a test tells "passed through untouched" from "replaced with an augmented
 * copy"; `registered` keeps the raw argument tuples.
 */
export function mockServer() {
	const _registeredTools: Record<string, RegisteredEntry> = {};
	const configs: Record<string, ToolConfig> = {};
	const registered: RegisterToolArgs[] = [];
	const server = {
		_registeredTools,
		registerTool: (...args: unknown[]) => {
			const [name, config, handler] = args as RegisterToolArgs;
			registered.push([name, config, handler]);
			configs[name] = config;
			const raw = config?.inputSchema;
			const inputSchema =
				raw && !(raw instanceof z.ZodType)
					? z.object(raw as z.ZodRawShape)
					: raw;
			_registeredTools[name] = {
				...(inputSchema !== undefined && { inputSchema }),
				handler,
				...(config?._meta ? { _meta: config._meta as ToolConfig } : {}),
			};
		},
	};
	return {
		server: server as unknown as Parameters<typeof withWaniwani>[0],
		_registeredTools,
		configs,
		registered,
		registerTool: (name: string, config: ToolConfig, handler: Handler) => {
			(server.registerTool as (n: string, c: ToolConfig, h: Handler) => void)(
				name,
				config,
				handler,
			);
		},
	};
}

/** The shape the MCP SDK would validate a call against, for assertions. */
export function shapeOf(schema: unknown): Record<string, unknown> {
	return (schema as { shape: Record<string, unknown> }).shape;
}

const base64url = (bytes: ArrayBuffer | Uint8Array) =>
	Buffer.from(bytes as ArrayBuffer).toString("base64url");
const jwtPart = (value: unknown) =>
	base64url(new TextEncoder().encode(JSON.stringify(value)));

async function signJwt(
	header: Record<string, unknown>,
	payload: Record<string, unknown>,
	key: CryptoKey,
): Promise<string> {
	const alg =
		header.alg ?? (key.algorithm.name === "ECDSA" ? "ES256" : "PS384");
	const input = `${jwtPart({ ...header, alg })}.${jwtPart(payload)}`;
	const params =
		key.algorithm.name === "ECDSA"
			? { name: "ECDSA", hash: "SHA-256" }
			: { name: "RSA-PSS", saltLength: 48 };
	const signature = await crypto.subtle.sign(
		params,
		key,
		new TextEncoder().encode(input),
	);
	return `${input}.${base64url(signature)}`;
}

export const newEcKey = () =>
	crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
		"sign",
		"verify",
	]);

export const MUSE_ISSUER = "https://muse.ai/poppy/agent.json";
const MUSE_JWKS_URI = "https://muse.ai/poppy/jwks.json";
export const PAP_USER_ID = "pap-user-1";

/**
 * A PAP personal agent that signs as Muse: an ES256 and a PS384 key in its key
 * set, a delegated key per token, and `fetch` answers for its client metadata
 * and key set. Made once, so every test file sees the keys the SDK caches.
 */
async function fakeMuse() {
	const ec = await newEcKey();
	const rsa = await crypto.subtle.generateKey(
		{
			name: "RSA-PSS",
			modulusLength: 2048,
			publicExponent: new Uint8Array([1, 0, 1]),
			hash: "SHA-384",
		},
		true,
		["sign", "verify"],
	);
	const keys = [
		{ ...(await crypto.subtle.exportKey("jwk", ec.publicKey)), kid: "ec-1" },
		{ ...(await crypto.subtle.exportKey("jwk", rsa.publicKey)), kid: "rsa-1" },
	];
	const fetched: string[] = [];

	return {
		rsaKey: rsa.privateKey,
		keys,
		jwksUri: MUSE_JWKS_URI,
		fetched,
		fetch: (async (input: string | URL | Request) => {
			const url = input instanceof Request ? input.url : String(input);
			fetched.push(url);
			if (url === MUSE_ISSUER) {
				return Response.json({
					client_id: MUSE_ISSUER,
					client_name: "Muse",
					jwks_uri: MUSE_JWKS_URI,
				});
			}
			if (url === MUSE_JWKS_URI) {
				return Response.json({ keys });
			}
			return new Response("not found", { status: 404 });
		}) as unknown as typeof fetch,
		/** A `Poppy-Session` value; each option breaks one part of it. */
		async token(
			options: {
				iss?: string;
				sid?: string;
				iat?: number;
				exp?: number;
				nbf?: number;
				signer?: CryptoKey;
				delegation?: {
					iss?: string;
					iat?: number;
					exp?: number;
					nbf?: number;
					alg?: string;
					kid?: string;
					jwk?: JsonWebKey;
					signer?: CryptoKey;
				};
			} = {},
		): Promise<string> {
			const now = Math.floor(Date.now() / 1000);
			const iss = options.iss ?? MUSE_ISSUER;
			const delegated = await newEcKey();
			const dlg = options.delegation ?? {};
			const delegation = await signJwt(
				{ typ: "poppy-delegation+jwt", kid: dlg.kid ?? "ec-1", alg: dlg.alg },
				{
					iss: dlg.iss ?? iss,
					iat: dlg.iat ?? now,
					exp: dlg.exp ?? now + 3600,
					nbf: dlg.nbf,
					jti: crypto.randomUUID(),
					cnf: {
						jwk:
							dlg.jwk ??
							(await crypto.subtle.exportKey("jwk", delegated.publicKey)),
					},
				},
				dlg.signer ?? ec.privateKey,
			);
			return signJwt(
				{ typ: "poppy-session+jwt", kid: "thumbprint", poppy_dlg: delegation },
				{
					iss,
					aud: "https://company.example",
					sid: options.sid ?? "task-1",
					sub: PAP_USER_ID,
					iat: options.iat ?? now,
					exp: options.exp,
					nbf: options.nbf,
					jti: crypto.randomUUID(),
					htm: "POST",
					htu: "https://mcp.company.example/mcp",
				},
				options.signer ?? delegated.privateKey,
			);
		},
	};
}

export const muse = await fakeMuse();

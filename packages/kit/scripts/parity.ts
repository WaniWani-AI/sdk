#!/usr/bin/env bun
/**
 * Record what a served kit app puts on the wire, and compare two recordings.
 *
 *   bun packages/kit/scripts/parity.ts record http://localhost:4000 before.json [calls.json]
 *   bun packages/kit/scripts/parity.ts diff before.json after.json
 *
 * A recording holds every MCP answer a host reads (initialize, the tool and
 * resource lists, each widget's HTML, one result per call in `calls.json` and
 * one for each tool called with no arguments), the HTTP answers around `/mcp`,
 * and the same widget reads as Claude and as a proxied request see them.
 *
 * Values that change on every build or every request are replaced before the
 * recording is written: the origin, content hashes in asset names and `?v=`,
 * and UUIDs. Everything else has to match byte for byte.
 */

/* biome-ignore-all lint/suspicious/noExplicitAny: live JSON-RPC payloads, see scripts/mcp.ts */

import { readFileSync, writeFileSync } from "node:fs";

type Call = { name: string; arguments: Record<string, unknown> };

const [mode, ...rest] = process.argv.slice(2);

function normalize(value: unknown, origin: string): unknown {
	const text = JSON.stringify(value)
		.split(origin)
		.join("<ORIGIN>")
		.replace(/localhost:\d+/g, "localhost:<PORT>")
		.replace(/127\.0\.0\.1:\d+/g, "127.0.0.1:<PORT>")
		.replace(/-[A-Za-z0-9_-]{8}\.(js|css)/g, "-<HASH>.$1")
		.replace(/\?v=[0-9a-f]{8}/g, "?v=<HASH>")
		.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, "<UUID>")
		.replace(/[0-9a-f]{32}\.claudemcpcontent\.com/g, "<HASH>.claudemcpcontent.com")
		.replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, "<JWT>")
		.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, "<TIME>");
	return JSON.parse(text);
}

/**
 * A value that satisfies a JSON schema, made the same way every time: the first
 * enum member, the default when there is one, and one item in each array. It
 * gets a call past input validation and into the tool's own handler.
 */
function example(schema: any): any {
	if (!schema || typeof schema !== "object") return null;
	if (schema.default !== undefined) return schema.default;
	if (schema.const !== undefined) return schema.const;
	if (Array.isArray(schema.enum)) return schema.enum[0];
	for (const key of ["anyOf", "oneOf", "allOf"]) {
		if (Array.isArray(schema[key]) && schema[key].length > 0) return example(schema[key][0]);
	}
	const type = Array.isArray(schema.type) ? schema.type[0] : schema.type;
	switch (type) {
		case "string":
			if (schema.format === "email") return "parity@example.com";
			if (schema.format === "date") return "2026-01-15";
			if (schema.format === "date-time") return "2026-01-15T10:00:00Z";
			if (schema.format === "uri" || schema.format === "url") return "https://example.com";
			return "x".repeat(Math.max(1, schema.minLength ?? 1));
		case "number":
		case "integer":
			return (
				schema.minimum ?? (schema.exclusiveMinimum !== undefined ? schema.exclusiveMinimum + 1 : 1)
			);
		case "boolean":
			return true;
		case "array":
			return Array.from({ length: Math.max(1, schema.minItems ?? 1) }, () => example(schema.items));
		case "null":
			return null;
		default: {
			const value: Record<string, unknown> = {};
			for (const [key, property] of Object.entries(schema.properties ?? {})) {
				if ((schema.required ?? []).includes(key)) value[key] = example(property);
			}
			return value;
		}
	}
}

async function rpc(
	url: string,
	method: string,
	params: unknown,
	headers: Record<string, string> = {},
): Promise<unknown> {
	const response = await fetch(url, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
			...headers,
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
	});
	const body = await response.text();
	const frame = body.split("\n").find((line) => line.startsWith("data: "));
	const raw = frame ? frame.slice(6) : body.trim();
	let payload: any;
	try {
		payload = raw ? JSON.parse(raw) : null;
	} catch {
		payload = raw;
	}
	return { status: response.status, payload };
}

/** The headers a host or a browser acts on. Date, etag and length are noise. */
const KEPT_HEADERS = [
	"content-type",
	"access-control-allow-origin",
	"access-control-allow-methods",
	"access-control-allow-headers",
	"access-control-allow-credentials",
	"access-control-expose-headers",
	"allow",
	"cache-control",
	"content-security-policy",
	"location",
	"www-authenticate",
	"x-content-type-options",
	"mcp-session-id",
	"vary",
];

async function http(
	url: string,
	init: RequestInit = {},
): Promise<{ status: number; headers: Record<string, string>; body: string }> {
	const response = await fetch(url, { redirect: "manual", ...init });
	const headers: Record<string, string> = {};
	for (const name of KEPT_HEADERS) {
		const value = response.headers.get(name);
		if (value !== null) headers[name] = value;
	}
	return { status: response.status, headers, body: await response.text() };
}

async function record(base: string, out: string, callsFile?: string): Promise<void> {
	const mcp = `${base}/mcp`;
	const calls: Call[] = callsFile ? JSON.parse(readFileSync(callsFile, "utf-8")) : [];
	const result: Record<string, unknown> = {};

	const init = {
		protocolVersion: "2025-06-18",
		capabilities: {},
		clientInfo: { name: "parity", version: "1" },
	};
	result.initialize = await rpc(mcp, "initialize", init);
	result.initializeAsMcpAppsHost = await rpc(mcp, "initialize", {
		...init,
		capabilities: {
			extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
		},
	});
	result.ping = await rpc(mcp, "ping", {});

	const tools = (await rpc(mcp, "tools/list", {})) as any;
	result["tools/list"] = tools;
	const resources = (await rpc(mcp, "resources/list", {})) as any;
	result["resources/list"] = resources;
	result["resources/templates/list"] = await rpc(mcp, "resources/templates/list", {});
	result["prompts/list"] = await rpc(mcp, "prompts/list", {});

	const reads: Record<string, unknown> = {};
	for (const resource of resources.payload?.result?.resources ?? []) {
		const uri: string = resource.uri;
		const bare = uri.replace(/\?.*$/, "");
		const name = bare.replace(/^.*\//, "").replace(/\.html$/, "");
		const variants: Record<string, [string, Record<string, string>]> = {
			listed: [uri, {}],
			bare: [bare, {}],
			wrongVersion: [`${bare}?v=00000000`, {}],
			legacyAppsSdk: [`ui://views/apps-sdk/${name}.html`, {}],
			legacyWidgetsExtApps: [`ui://widgets/ext-apps/${name}.html`, {}],
			legacyWidgetsAppsSdk: [`ui://widgets/apps-sdk/${name}.html`, {}],
			asClaude: [uri, { "User-Agent": "claude-user" }],
			asChatGPT: [uri, { "User-Agent": "openai-mcp/1.0.0" }],
			proxied: [
				uri,
				{
					"X-Forwarded-Host": "apps.example.com",
					"X-Forwarded-Proto": "https",
					"X-Forwarded-Prefix": "/prefix",
				},
			],
		};
		for (const [variant, [target, headers]] of Object.entries(variants)) {
			reads[`${name} ${variant}`] = await rpc(mcp, "resources/read", { uri: target }, headers);
		}
	}
	result["resources/read"] = reads;

	const results: Record<string, unknown> = {};
	for (const tool of tools.payload?.result?.tools ?? []) {
		results[`${tool.name} {}`] = await rpc(mcp, "tools/call", { name: tool.name, arguments: {} });
		results[`${tool.name} example`] = await rpc(mcp, "tools/call", {
			name: tool.name,
			arguments: example(tool.inputSchema ?? {}),
		});
	}
	for (const [index, call] of calls.entries()) {
		results[`${index} ${call.name}`] = await rpc(mcp, "tools/call", call);
	}
	results["unknown tool"] = await rpc(mcp, "tools/call", { name: "no-such-tool", arguments: {} });
	result["tools/call"] = results;

	const origin = { Origin: "https://chatgpt.com" };
	const routes: Record<string, unknown> = {
		"GET /mcp": await http(mcp, { headers: { Accept: "text/event-stream" } }),
		"DELETE /mcp": await http(mcp, { method: "DELETE" }),
		"OPTIONS /mcp": await http(mcp, {
			method: "OPTIONS",
			headers: { ...origin, "Access-Control-Request-Method": "POST" },
		}),
		// What a browser MCP client sends before its first call.
		"OPTIONS /mcp from a browser client": await http(mcp, {
			method: "OPTIONS",
			headers: {
				Origin: "https://host.example",
				"Access-Control-Request-Method": "POST",
				"Access-Control-Request-Headers": "content-type, mcp-protocol-version, authorization",
			},
		}),
		"POST /mcp with origin": await http(mcp, {
			method: "POST",
			headers: {
				...origin,
				"Content-Type": "application/json",
				Accept: "application/json, text/event-stream",
			},
			body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping", params: {} }),
		}),
		"POST /mcp bad json": await http(mcp, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json, text/event-stream",
			},
			body: "{",
		}),
		"GET /docs": await http(`${base}/docs`),
		"GET /favicon.svg": await http(`${base}/favicon.svg`),
		"GET /favicon.ico": await http(`${base}/favicon.ico`),
		"GET /": await http(`${base}/`),
		"GET /nope": await http(`${base}/nope`),
		"GET /.well-known/oauth-protected-resource": await http(
			`${base}/.well-known/oauth-protected-resource`,
		),
		"GET /.well-known/oauth-authorization-server": await http(
			`${base}/.well-known/oauth-authorization-server`,
		),
		"GET /.well-known/openai-apps-challenge": await http(
			`${base}/.well-known/openai-apps-challenge`,
		),
	};

	// Every asset the widget HTML links to, as a browser inside the host's frame
	// fetches it: cross-origin, so the CORS answer matters as much as the body.
	const linked = new Set<string>();
	for (const read of Object.values(reads) as any[]) {
		for (const content of read.payload?.result?.contents ?? []) {
			for (const match of String(content.text ?? "").matchAll(
				/(?:href|import\()\s*=?\s*['"]([^'"]+)['"]/g,
			)) {
				if (match[1]?.startsWith(base)) linked.add(match[1]);
			}
		}
	}
	for (const asset of linked) {
		const response = await http(asset, { headers: origin });
		routes[`GET ${asset.slice(base.length)}`] = {
			...response,
			body: response.body.length > 0 ? "<bytes>" : "",
		};
		const preflight = await http(asset, {
			method: "OPTIONS",
			headers: { ...origin, "Access-Control-Request-Method": "GET" },
		});
		routes[`OPTIONS ${asset.slice(base.length)}`] = preflight;
	}
	routes["GET /assets/missing.js"] = await http(`${base}/assets/missing.js`, { headers: origin });
	result.http = routes;

	writeFileSync(out, `${JSON.stringify(normalize(result, base), null, 2)}\n`);
	console.log(`recorded ${out}`);
}

/** Every leaf path where the two recordings differ. */
function diff(a: unknown, b: unknown, path: string, out: string[]): void {
	if (JSON.stringify(a) === JSON.stringify(b)) return;
	const isObject = (v: unknown) => v !== null && typeof v === "object";
	if (isObject(a) && isObject(b) && Array.isArray(a) === Array.isArray(b)) {
		const keys = new Set([...Object.keys(a as object), ...Object.keys(b as object)]);
		for (const key of keys) {
			diff((a as any)[key], (b as any)[key], `${path}/${key}`, out);
		}
		return;
	}
	out.push(`${path}\n  before: ${JSON.stringify(a)}\n  after:  ${JSON.stringify(b)}`);
}

if (mode === "record") {
	const [base, out, calls] = rest;
	if (!base || !out) throw new Error("usage: parity.ts record <base-url> <out.json> [calls.json]");
	await record(base.replace(/\/$/, ""), out, calls);
} else if (mode === "diff") {
	const [before, after] = rest;
	if (!before || !after) throw new Error("usage: parity.ts diff <before.json> <after.json>");
	const differences: string[] = [];
	diff(
		JSON.parse(readFileSync(before, "utf-8")),
		JSON.parse(readFileSync(after, "utf-8")),
		"",
		differences,
	);
	if (differences.length === 0) {
		console.log("no differences");
	} else {
		console.log(differences.join("\n\n"));
		console.log(`\n${differences.length} difference(s)`);
		process.exit(1);
	}
} else {
	throw new Error("usage: parity.ts record|diff ...");
}

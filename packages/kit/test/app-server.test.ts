/**
 * The production server as a host reaches it over HTTP: the CORS answers on
 * `/mcp`, the favicon routes, and the widget domain Claude frames a view on.
 * Each test serves a real `AppServer` on a free port and talks to it with
 * `fetch`.
 */

import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { defineWidget } from "../src/index.ts";
import { AppServer } from "../src/runtime/app-server.ts";
import { registerApp } from "../src/server.ts";

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';
const saved = {
	NODE_ENV: process.env.NODE_ENV,
	VERCEL: process.env.VERCEL,
	entry: process.argv[1],
};

const open: Server[] = [];

beforeAll(() => {
	process.env.NODE_ENV = "production";
	process.env.VERCEL = "1";
	// A production build of one widget: the server reads the manifest beside
	// its entry script, `dist/server.js`.
	const dist = join(mkdtempSync(join(tmpdir(), "app-server-")), "dist");
	mkdirSync(join(dist, "assets", ".vite"), { recursive: true });
	writeFileSync(join(dist, "server.js"), "");
	writeFileSync(
		join(dist, "assets", ".vite", "manifest.json"),
		JSON.stringify({
			"src/views/quote.tsx": { file: "assets/quote-abc12345.js", name: "quote", isEntry: true },
			"style.css": { file: "assets/style-def67890.css" },
		}),
	);
	process.argv[1] = join(dist, "server.js");
});

afterEach(() => {
	for (const server of open.splice(0)) server.close();
});

afterAll(() => {
	process.env.NODE_ENV = saved.NODE_ENV;
	if (saved.VERCEL === undefined) delete process.env.VERCEL;
	else process.env.VERCEL = saved.VERCEL;
	process.argv[1] = saved.entry as string;
});

/** Serve an app with the given favicon and widgets; returns its origin. */
async function serve({
	favicon,
	widgets = [],
}: {
	favicon?: string;
	widgets?: Array<{ name: string; def: unknown }>;
}): Promise<string> {
	const server = new AppServer({ name: "test-app", version: "1.0.0" }, { capabilities: {} });
	await registerApp(server, { tools: [], widgets: widgets as never, flows: [], favicon });
	const app = await server.run();
	if (!app) throw new Error("run() did not return the Express app under VERCEL=1");
	const http = app.listen(0);
	open.push(http);
	await new Promise((resolve) => http.once("listening", resolve));
	return `http://localhost:${(http.address() as AddressInfo).port}`;
}

async function rpc(
	origin: string,
	method: string,
	params: unknown,
	headers: Record<string, string> = {},
) {
	const response = await fetch(`${origin}/mcp`, {
		method: "POST",
		headers: {
			"content-type": "application/json",
			accept: "application/json, text/event-stream",
			...headers,
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
	});
	// biome-ignore lint/suspicious/noExplicitAny: live JSON-RPC payloads, read by path in each test
	return { response, body: (await response.json()) as { result?: any; error?: unknown } };
}

describe("CORS on /mcp", () => {
	test("OPTIONS /mcp answers a preflight from another origin", async () => {
		const origin = await serve({});
		const response = await fetch(`${origin}/mcp`, {
			method: "OPTIONS",
			headers: {
				Origin: "https://host.example",
				"Access-Control-Request-Method": "POST",
				"Access-Control-Request-Headers": "content-type, mcp-protocol-version, authorization",
			},
		});
		expect(response.status).toBe(204);
		expect(response.headers.get("access-control-allow-origin")).toBe("*");
		expect(response.headers.get("access-control-allow-headers")).toContain("mcp-protocol-version");
		expect(response.headers.get("access-control-expose-headers")).toBe("WWW-Authenticate");
	});

	test("POST /mcp exposes WWW-Authenticate", async () => {
		const origin = await serve({});
		const { response } = await rpc(origin, "tools/list", {}, { Origin: "https://host.example" });
		expect(response.status).toBe(200);
		expect(response.headers.get("access-control-allow-origin")).toBe("*");
		expect(response.headers.get("access-control-expose-headers")).toBe("WWW-Authenticate");
	});
});

describe("health check", () => {
	test("GET /health answers 200 and is never cached", async () => {
		const origin = await serve({});
		const response = await fetch(`${origin}/health`);
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(await response.json()).toEqual({ status: "ok" });
	});
});

describe("favicon", () => {
	test("favicon.svg serves the app's SVG", async () => {
		const origin = await serve({ favicon: SVG });
		const response = await fetch(`${origin}/favicon.svg`);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toStartWith("image/svg+xml");
		expect(response.headers.get("content-security-policy")).toBe(
			"default-src 'none'; style-src 'unsafe-inline'",
		);
		expect(response.headers.get("cache-control")).toBe("public, max-age=86400");
		expect(await response.text()).toBe(SVG);
	});

	test("favicon.ico redirects to the SVG", async () => {
		const origin = await serve({ favicon: SVG });
		const response = await fetch(`${origin}/favicon.ico`, { redirect: "manual" });
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe("/favicon.svg");
	});

	test("markup that is not SVG is not served", async () => {
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		try {
			const origin = await serve({ favicon: "<html></html>" });
			expect((await fetch(`${origin}/favicon.svg`)).status).toBe(404);
			expect((await fetch(`${origin}/favicon.ico`, { redirect: "manual" })).status).toBe(404);
			expect(warn).toHaveBeenCalledWith(
				"[waniwani] `favicon` is not SVG markup, so /favicon.svg is not served",
			);
		} finally {
			warn.mockRestore();
		}
	});
});

describe("widget domain", () => {
	test("Claude gets a per-server widget domain", async () => {
		const quote = defineWidget({
			title: "Quote",
			description: "Shows a quote.",
			data: { amount: z.number() },
		});
		const origin = await serve({ widgets: [{ name: "quote", def: quote }] });
		const listed = await rpc(origin, "resources/list", {});
		const uri = listed.body.result.resources[0].uri as string;
		const read = await rpc(origin, "resources/read", { uri }, { "user-agent": "claude-user" });
		const hash = createHash("sha256").update(`${origin}/mcp`).digest("hex").slice(0, 32);
		expect(read.body.result.contents[0]._meta.ui.domain).toBe(`${hash}.claudemcpcontent.com`);
	});

	test("a server started outside its folder keeps the widget's version key", async () => {
		// The working directory has no dist/: the manifest is found beside the entry.
		const quote = defineWidget({
			title: "Quote",
			description: "Shows a quote.",
			data: { amount: z.number() },
		});
		const origin = await serve({ widgets: [{ name: "quote", def: quote }] });
		const listed = await rpc(origin, "resources/list", {});
		expect(listed.body.result.resources[0].uri).toMatch(/\?v=[0-9a-f]{8}$/);
		const read = await rpc(origin, "resources/read", { uri: listed.body.result.resources[0].uri });
		expect(read.body.result.contents[0].text).toContain("/assets/assets/quote-abc12345.js");
	});
});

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
import { productionHtml } from "../src/runtime/html.ts";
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
	// A production build of two widgets: the server reads the manifest beside
	// its entry script, `dist/server.js`.
	const dist = join(mkdtempSync(join(tmpdir(), "app-server-")), "dist");
	mkdirSync(join(dist, "assets", ".vite"), { recursive: true });
	mkdirSync(join(dist, "assets", "assets"));
	writeFileSync(join(dist, "server.js"), "");
	writeFileSync(join(dist, "assets", "assets", "quote-abc12345.js"), "// current quote");
	writeFileSync(join(dist, "assets", "assets", "style-def67890.css"), "/* current style */");
	writeFileSync(
		join(dist, "assets", ".vite", "manifest.json"),
		JSON.stringify({
			"src/views/quote.tsx": { file: "assets/quote-abc12345.js", name: "quote", isEntry: true },
			"src/views/quote-detail.tsx": {
				file: "assets/quote-detail-abc12345.js",
				name: "quote-detail",
				isEntry: true,
			},
			"modal-provider.js": { file: "assets/modal-provider-abc12345.js", name: "modal-provider" },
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

describe("a widget page from an earlier build", () => {
	/** The bundle and stylesheet URLs a page loads. */
	function links(html: string): { script: string; style: string } {
		return {
			script: /import\('([^']+)'\)/.exec(html)?.[1] as string,
			style: /<link[^>]+href="([^"]+)"/.exec(html)?.[1] as string,
		};
	}

	/** The module at `url`, run with `window` as the page left it and its imports recorded. */
	async function runModule(
		url: string,
		code: string,
		window: Record<string, unknown>,
	): Promise<string[]> {
		const imported: string[] = [];
		const body = code.replaceAll("import.meta.url", "url").replaceAll("import(", "load(");
		const run = new Function("window", "url", "load", `return (async () => {${body}})()`);
		await run(window, url, async (specifier: string) => imported.push(specifier));
		return imported;
	}

	const get = (url: string) =>
		fetch(url, { headers: { Origin: "https://host.example" }, redirect: "manual" });

	test("its bundle URL loads the widget's current bundle", async () => {
		const origin = await serve({});
		const { script } = links(
			productionHtml({
				serverUrl: origin,
				// A Vite hash can hold a dash.
				viewFile: "assets/quote-Zz-9_x-1.js",
				styleFile: "assets/style-Zz-9_x-1.css",
			}),
		);
		const response = await get(script);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toStartWith("text/javascript");
		expect(response.headers.get("access-control-allow-origin")).toBe("*");
		expect(response.headers.get("cache-control")).toBe("no-store");
		// An import, not the bundle's code: the bundle's own chunks import it by its
		// current name, and a second URL for it would be a second copy of the widget.
		const waniwani = { hostType: "mcp-app", serverUrl: origin };
		const window = { waniwani };
		const [specifier, ...rest] = await runModule(script, await response.text(), window);
		expect(rest).toEqual([]);
		expect(window.waniwani).toBe(waniwani);
		const current = await get(new URL(specifier as string, script).href);
		expect(await current.text()).toBe("// current quote");
	});

	test("a kit 1 page, which has no window.waniwani, gets one", async () => {
		const origin = await serve({});
		const code = await (await get(`${origin}/assets/assets/quote-old12345.js`)).text();
		// The public URL, with the path prefix a proxy mounted the server under.
		for (const serverUrl of ["https://app.example", "https://app.example/v1"]) {
			const window: Record<string, unknown> = {};
			const url = `${serverUrl}/assets/assets/quote-old12345.js`;
			expect(await runModule(url, code, window)).toEqual(["./quote-abc12345.js"]);
			expect(window.waniwani).toEqual({ hostType: "mcp-app", serverUrl });
		}
	});

	test("its stylesheet URL redirects to the current stylesheet", async () => {
		const origin = await serve({});
		const old = `${origin}/assets/assets/style-old67890.css`;
		const response = await get(old);
		expect(response.status).toBe(302);
		expect(response.headers.get("access-control-allow-origin")).toBe("*");
		expect(response.headers.get("cache-control")).toBe("no-store");
		// Relative, so it holds under a proxy's path prefix.
		expect(response.headers.get("location")).toBe("./style-def67890.css");
		expect(await (await fetch(old)).text()).toBe("/* current style */");
	});

	test("a widget whose name starts with another's gets its own bundle", async () => {
		const origin = await serve({});
		const response = await get(`${origin}/assets/assets/quote-detail-old12345.js`);
		expect(await response.text()).toContain("./quote-detail-abc12345.js");
	});

	test("current files are served as they are", async () => {
		const origin = await serve({});
		const response = await get(`${origin}/assets/assets/quote-abc12345.js`);
		expect(await response.text()).toBe("// current quote");
	});

	test("anything but an earlier entry of a current widget is a 404", async () => {
		const origin = await serve({});
		for (const file of [
			"assets/removed-old12345.js",
			"assets/modal-provider-old12345.js",
			"assets/quote.js",
			"assets/quote-old12345.css",
			"assets/quote-old12345.js.map",
			"quote-old12345.js",
			// In the manifest with no file behind it: an import of itself would never settle.
			"assets/quote-detail-abc12345.js",
		]) {
			expect((await get(`${origin}/assets/${file}`)).status).toBe(404);
		}
	});
});

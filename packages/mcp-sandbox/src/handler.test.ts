import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	createRequestHandler,
	framePageCsp,
	PROXY_PAGE_PATH,
	parseFrameAncestors,
	proxyPageCsp,
	SECURITY_TXT_PATH,
} from "./handler";
import { FRAME_PAGE_HTML, PROXY_PAGE_HTML } from "./proxy-page";

const HOST = "https://sandbox.example.test";
const DASHBOARDS = ["https://app.waniwani.ai", "https://eu.app.waniwani.ai"];
const handler = createRequestHandler({
	frameAncestors: ["https://dash.example.test", "https://eu.dash.example.test"],
});

function get(path: string, init?: RequestInit): Response {
	return handler(new Request(`${HOST}${path}`, init));
}

/** CSP directives by name, each with its source list. */
function cspDirectives(csp: string | null): Map<string, string[]> {
	const directives = new Map<string, string[]>();
	for (const part of (csp ?? "").split(";")) {
		const [name, ...sources] = part.trim().split(/\s+/);
		if (name) {
			expect(directives.has(name.toLowerCase())).toBe(false);
			directives.set(name.toLowerCase(), sources);
		}
	}
	return directives;
}

function expectHostHeaders(response: Response) {
	expect(response.headers.get("referrer-policy")).toBe("no-referrer");
	expect(response.headers.get("x-content-type-options")).toBe("nosniff");
	expect(response.headers.get("set-cookie")).toBeNull();
}

describe("the proxy page", () => {
	test("is served at /proxy", () => {
		expect(PROXY_PAGE_PATH).toBe("/proxy");
	});

	test("GET /proxy answers the proxy page in text/html", async () => {
		const response = get("/proxy");
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toStartWith("text/html");
		expect(await response.text()).toBe(PROXY_PAGE_HTML);
	});

	test("is never cached", () => {
		const cacheControl = get("/proxy").headers.get("cache-control") ?? "";
		expect(cacheControl.split(/\s*,\s*/)).toContain("no-store");
	});

	test("carries the host headers and sets no cookie", () => {
		expectHostHeaders(get("/proxy"));
	});

	test("may be framed only by the configured dashboards", () => {
		const directives = cspDirectives(
			get("/proxy").headers.get("content-security-policy"),
		);
		expect([...(directives.get("frame-ancestors") ?? [])].sort()).toEqual([
			"https://dash.example.test",
			"https://eu.dash.example.test",
		]);
	});

	test("a CSP that restricts scripts still lets the inline proxy script run", () => {
		const directives = cspDirectives(
			get("/proxy").headers.get("content-security-policy"),
		);
		const scriptSources =
			directives.get("script-src") ?? directives.get("default-src");
		if (scriptSources === undefined) {
			return;
		}
		const allowsInline =
			scriptSources.includes("'unsafe-inline'") ||
			scriptSources.some((source) => source.startsWith("'sha"));
		expect(allowsInline).toBe(true);
	});

	test("a query string on /proxy still serves the page", async () => {
		const response = get("/proxy?uri=ui%3A%2F%2Fx&_retry=1");
		expect(response.status).toBe(200);
		expect(await response.text()).toBe(PROXY_PAGE_HTML);
	});

	test("HEAD /proxy answers the headers without a body", async () => {
		const response = get("/proxy", { method: "HEAD" });
		expect(response.status).toBe(200);
		expectHostHeaders(response);
		expect(await response.text()).toBe("");
	});
});

describe("the frame page", () => {
	test("GET /frame answers the frame page in text/html", async () => {
		const response = get("/frame");
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toStartWith("text/html");
		expect(await response.text()).toBe(FRAME_PAGE_HTML);
	});

	test("is never cached", () => {
		const cacheControl = get("/frame").headers.get("cache-control") ?? "";
		expect(cacheControl.split(/\s*,\s*/)).toContain("no-store");
	});

	test("carries the host headers and sets no cookie", () => {
		expectHostHeaders(get("/frame"));
	});

	test("its CSP holds exactly frame-ancestors, object-src and sandbox", () => {
		const directives = cspDirectives(
			get("/frame").headers.get("content-security-policy"),
		);
		expect([...directives.keys()].sort()).toEqual([
			"frame-ancestors",
			"object-src",
			"sandbox",
		]);
		expect(directives.get("object-src")).toEqual(["'none'"]);
	});

	test("its CSP sets nothing that would restrict the widget", () => {
		const directives = cspDirectives(
			get("/frame").headers.get("content-security-policy"),
		);
		for (const name of [
			"default-src",
			"script-src",
			"script-src-elem",
			"connect-src",
			"img-src",
			"style-src",
		]) {
			expect(directives.has(name)).toBe(false);
		}
	});

	test("its CSP sandboxes the page with exactly allow-scripts and allow-forms", () => {
		const directives = cspDirectives(
			get("/frame").headers.get("content-security-policy"),
		);
		expect([...(directives.get("sandbox") ?? [])].sort()).toEqual([
			"allow-forms",
			"allow-scripts",
		]);
	});

	test("may be framed by this host and the configured dashboards only", () => {
		const directives = cspDirectives(
			get("/frame").headers.get("content-security-policy"),
		);
		expect([...(directives.get("frame-ancestors") ?? [])].sort()).toEqual([
			"https://dash.example.test",
			"https://eu.dash.example.test",
			HOST,
		]);
	});

	test("takes this host's origin from the request, port included", () => {
		const local = createRequestHandler({
			frameAncestors: ["http://localhost:3000"],
		});
		const directives = cspDirectives(
			local(new Request("http://127.0.0.1:3999/frame")).headers.get(
				"content-security-policy",
			),
		);
		expect([...(directives.get("frame-ancestors") ?? [])].sort()).toEqual([
			"http://127.0.0.1:3999",
			"http://localhost:3000",
		]);
	});

	test("the proxy page CSP does not gain the frame page directives", () => {
		const directives = cspDirectives(
			get("/proxy").headers.get("content-security-policy"),
		);
		expect(directives.has("sandbox")).toBe(false);
		expect([...(directives.get("frame-ancestors") ?? [])]).not.toContain(HOST);
	});

	test("a query string on /frame still serves the frame page", async () => {
		const response = get("/frame?uri=ui%3A%2F%2Fx&_retry=1");
		expect(response.status).toBe(200);
		expect(await response.text()).toBe(FRAME_PAGE_HTML);
		expect(response.headers.get("cache-control") ?? "").toContain("no-store");
	});

	test("HEAD /frame answers the headers without a body", async () => {
		const response = get("/frame", { method: "HEAD" });
		expect(response.status).toBe(200);
		expectHostHeaders(response);
		expect(response.headers.get("content-type")).toStartWith("text/html");
		expect(response.headers.get("cache-control") ?? "").toContain("no-store");
		expect(
			cspDirectives(response.headers.get("content-security-policy")).has(
				"sandbox",
			),
		).toBe(true);
		expect(await response.text()).toBe("");
	});

	for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
		test(`${method} /frame does not serve the frame page`, async () => {
			const response = get("/frame", { method });
			expect(response.status).toBeGreaterThanOrEqual(400);
			expectHostHeaders(response);
			expect(await response.text()).not.toContain("sandbox-frame-ready");
		});
	}
});

describe("framePageCsp", () => {
	test("lists the sandbox origin, then exactly the given origins, in frame-ancestors", () => {
		const directives = cspDirectives(
			framePageCsp({
				config: {
					frameAncestors: ["https://a.example.test", "http://localhost:3000"],
				},
				sandboxOrigin: "https://sandbox.example.test",
			}),
		);
		expect([...(directives.get("frame-ancestors") ?? [])].sort()).toEqual([
			"http://localhost:3000",
			"https://a.example.test",
			"https://sandbox.example.test",
		]);
		expect([...(directives.get("sandbox") ?? [])].sort()).toEqual([
			"allow-forms",
			"allow-scripts",
		]);
		expect(directives.get("object-src")).toEqual(["'none'"]);
	});

	test("never allows every site to frame the page or same-origin in the sandbox", () => {
		const directives = cspDirectives(
			framePageCsp({
				config: { frameAncestors: DASHBOARDS },
				sandboxOrigin: HOST,
			}),
		);
		const ancestors = directives.get("frame-ancestors") ?? [];
		expect(ancestors).not.toContain("*");
		expect(ancestors).not.toContain("https:");
		expect(ancestors).not.toContain("'self'");
		expect(directives.get("sandbox") ?? []).not.toContain("allow-same-origin");
	});
});

describe("proxyPageCsp", () => {
	test("lists exactly the given origins in frame-ancestors", () => {
		const directives = cspDirectives(
			proxyPageCsp({
				config: { frameAncestors: ["http://localhost:3000"] },
				sandboxOrigin: HOST,
			}),
		);
		expect(directives.get("frame-ancestors")).toEqual([
			"http://localhost:3000",
		]);
	});

	test("never allows every site to frame the page", () => {
		const directives = cspDirectives(
			proxyPageCsp({
				config: { frameAncestors: DASHBOARDS },
				sandboxOrigin: HOST,
			}),
		);
		const ancestors = directives.get("frame-ancestors") ?? [];
		expect(ancestors).not.toContain("*");
		expect(ancestors).not.toContain("https:");
		expect(ancestors).not.toContain("http:");
	});

	test("is frame-ancestors, object-src 'none' and frame-src on the exact /frame path of the sandbox origin", () => {
		expect(
			proxyPageCsp({
				config: { frameAncestors: DASHBOARDS },
				sandboxOrigin: "https://sandbox.waniwani.tools",
			}),
		).toBe(
			"frame-ancestors https://app.waniwani.ai https://eu.app.waniwani.ai; object-src 'none'; frame-src https://sandbox.waniwani.tools/frame",
		);
	});

	for (const origin of [
		"https://sandbox.example.test",
		"http://127.0.0.1:3999",
		"http://localhost:4000",
		"https://other-sandbox.example.test:8443",
	]) {
		test(`frame-src holds only ${origin}/frame, whatever the frame ancestors`, () => {
			const directives = cspDirectives(
				proxyPageCsp({
					config: { frameAncestors: ["https://dash.example.test"] },
					sandboxOrigin: origin,
				}),
			);
			expect(directives.get("frame-src")).toEqual([`${origin}/frame`]);
			expect(directives.get("frame-ancestors")).toEqual([
				"https://dash.example.test",
			]);
		});
	}

	test("frame-src never names a dashboard, a bare origin, a trailing slash or a keyword", () => {
		const directives = cspDirectives(
			proxyPageCsp({
				config: { frameAncestors: DASHBOARDS },
				sandboxOrigin: HOST,
			}),
		);
		const frameSources = directives.get("frame-src") ?? [];
		expect(frameSources).toHaveLength(1);
		for (const forbidden of [
			HOST,
			`${HOST}/`,
			`${HOST}/frame/`,
			"'self'",
			"*",
			"https:",
			...DASHBOARDS,
		]) {
			expect(frameSources).not.toContain(forbidden);
		}
	});
});

describe("the proxy page CSP header keeps the widget frame on /frame", () => {
	test("GET /proxy carries exactly frame-ancestors, object-src 'none' and frame-src of this host's /frame", () => {
		expect(get("/proxy").headers.get("content-security-policy")).toBe(
			`frame-ancestors https://dash.example.test https://eu.dash.example.test; object-src 'none'; frame-src ${HOST}/frame`,
		);
	});

	test("HEAD /proxy carries the same frame-src", () => {
		const directives = cspDirectives(
			get("/proxy", { method: "HEAD" }).headers.get("content-security-policy"),
		);
		expect(directives.get("frame-src")).toEqual([`${HOST}/frame`]);
	});

	test("a query string on /proxy does not reach frame-src", () => {
		const directives = cspDirectives(
			get("/proxy?uri=ui%3A%2F%2Fx&_retry=1").headers.get(
				"content-security-policy",
			),
		);
		expect(directives.get("frame-src")).toEqual([`${HOST}/frame`]);
	});

	for (const requestUrl of [
		"http://127.0.0.1:3999/proxy",
		"http://localhost:4000/proxy",
		"https://sandbox.waniwani.tools/proxy",
		"https://preview-123.example.test:8443/proxy",
	]) {
		test(`takes the origin of ${requestUrl}, port included`, () => {
			const origin = new URL(requestUrl).origin;
			const directives = cspDirectives(
				handler(new Request(requestUrl)).headers.get("content-security-policy"),
			);
			expect(directives.get("frame-src")).toEqual([`${origin}/frame`]);
		});
	}

	test("the frame page CSP does not gain a frame-src, so the widget's own frameDomains still decide", () => {
		const directives = cspDirectives(
			get("/frame").headers.get("content-security-policy"),
		);
		expect(directives.has("frame-src")).toBe(false);
		expect(directives.has("child-src")).toBe(false);
	});

	for (const path of ["/", "/.well-known/security.txt", "/nope"]) {
		test(`${path} does not gain the proxy frame-src`, () => {
			const directives = cspDirectives(
				get(path).headers.get("content-security-policy"),
			);
			expect(directives.get("frame-src")).toBeUndefined();
		});
	}
});

describe("the ownership page and security.txt", () => {
	test("GET / answers a plain HTML page with no script", async () => {
		const response = get("/");
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toStartWith("text/html");
		const body = await response.text();
		expect(body.toLowerCase()).toContain("<html");
		expect(body.toLowerCase()).not.toContain("<script");
		expectHostHeaders(response);
	});

	test("GET /.well-known/security.txt answers RFC 9116 fields as text/plain", async () => {
		expect(SECURITY_TXT_PATH).toBe("/.well-known/security.txt");
		const before = Date.now();
		const response = get("/.well-known/security.txt");
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toStartWith("text/plain");
		expectHostHeaders(response);
		const body = await response.text();
		const fields = body
			.split(/\r?\n/)
			.filter((line) => line.length > 0 && !line.startsWith("#"))
			.map((line) => {
				const at = line.indexOf(":");
				return [line.slice(0, at).toLowerCase(), line.slice(at + 1).trim()];
			});
		const values = (name: string) =>
			fields.filter(([field]) => field === name).map(([, value]) => value);
		expect(values("contact").length).toBeGreaterThanOrEqual(1);
		expect(values("expires")).toHaveLength(1);
		const expires = Date.parse(values("expires")[0]);
		expect(expires).toBeGreaterThan(before);
		expect(expires).toBeLessThan(before + 365 * 24 * 60 * 60 * 1000);
		expect(values("policy")).toHaveLength(1);
		expect(values("canonical")).toEqual([`${HOST}/.well-known/security.txt`]);
	});
});

describe("every other path is 404", () => {
	for (const path of [
		"/proxy/",
		"/Proxy",
		"/PROXY",
		"/proxy.html",
		"/proxy/x",
		"//proxy",
		"/%70roxy",
		"/api/index",
		"/api/index.ts",
		"/index.html",
		"/favicon.ico",
		"/robots.txt",
		"/.gitkeep",
		"/.well-known/",
		"/.well-known/security.txt/",
		"/security.txt",
		"/.well-known/SECURITY.TXT",
		"/frame/",
		"/Frame",
		"/FRAME",
		"/frame.html",
		"/frame/x",
		"//frame",
		"/%66rame",
		"/proxy/frame",
		"/frames",
	]) {
		test(`GET ${path} is 404 with the host headers`, async () => {
			const response = get(path);
			expect(response.status).toBe(404);
			expectHostHeaders(response);
			const body = await response.text();
			expect(body).not.toContain("sandbox-proxy-ready");
			expect(body).not.toContain("sandbox-frame-ready");
		});
	}

	for (const method of ["POST", "PUT", "DELETE", "PATCH", "OPTIONS"]) {
		test(`${method} /proxy does not serve the proxy page`, async () => {
			const response = get("/proxy", { method });
			expect(response.status).toBeGreaterThanOrEqual(400);
			expectHostHeaders(response);
			expect(await response.text()).not.toContain("sandbox-proxy-ready");
		});
	}
});

describe("parseFrameAncestors", () => {
	test("falls back to the two dashboards when the variable is unset or blank", () => {
		for (const value of [undefined, "", "   ", "\n\t "]) {
			expect([...parseFrameAncestors(value)].sort()).toEqual(
				[...DASHBOARDS].sort(),
			);
		}
	});

	test("reads one origin", () => {
		expect(parseFrameAncestors("https://dash.example.test")).toEqual([
			"https://dash.example.test",
		]);
	});

	test("reads origins separated by any whitespace, keeping their order", () => {
		expect(
			parseFrameAncestors(
				"  https://a.example.test \t http://localhost:3000\nhttps://b.example.test:8443  ",
			),
		).toEqual([
			"https://a.example.test",
			"http://localhost:3000",
			"https://b.example.test:8443",
		]);
	});

	for (const value of [
		"*",
		"'self'",
		"'none'",
		"https:",
		"https://*",
		"https://*.example.test",
		"http://*:3000",
		"https://a.example.test/",
		"https://a.example.test/dashboard",
		"https://a.example.test?x=1",
		"https://a.example.test#x",
		"a.example.test",
		"//a.example.test",
		"javascript:alert(1)",
		"data:text/html,x",
		"ftp://a.example.test",
		"ws://a.example.test",
		"https://a.example.test;script-src",
		"https://a.example.test,https://b.example.test",
		"https://user@a.example.test",
	]) {
		test(`refuses ${JSON.stringify(value)}`, () => {
			expect(() => parseFrameAncestors(value)).toThrow();
		});
	}

	test("one bad entry among good ones refuses the whole value", () => {
		expect(() =>
			parseFrameAncestors("https://a.example.test * https://b.example.test"),
		).toThrow();
		expect(() =>
			parseFrameAncestors("https://a.example.test https://*.example.test"),
		).toThrow();
	});
});

describe("handleRequest with no MCP_SANDBOX_FRAME_ANCESTORS", () => {
	test("lets only the two dashboards frame the proxy page", async () => {
		const saved = process.env.MCP_SANDBOX_FRAME_ANCESTORS;
		delete process.env.MCP_SANDBOX_FRAME_ANCESTORS;
		try {
			const { handleRequest } = await import(`./handler?fresh=${Date.now()}`);
			const response: Response = handleRequest(new Request(`${HOST}/proxy`));
			const directives = cspDirectives(
				response.headers.get("content-security-policy"),
			);
			expect([...(directives.get("frame-ancestors") ?? [])].sort()).toEqual(
				[...DASHBOARDS].sort(),
			);
			const frame: Response = handleRequest(new Request(`${HOST}/frame`));
			const frameDirectives = cspDirectives(
				frame.headers.get("content-security-policy"),
			);
			expect(
				[...(frameDirectives.get("frame-ancestors") ?? [])].sort(),
			).toEqual([...DASHBOARDS, HOST].sort());
		} finally {
			if (saved !== undefined) {
				process.env.MCP_SANDBOX_FRAME_ANCESTORS = saved;
			}
		}
	});
});

describe("deployment config", () => {
	const root = join(import.meta.dir, "..");
	const vercel = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8"));

	test("the function is pinned to fra1 only", () => {
		expect(vercel.regions).toEqual(["fra1"]);
	});

	test("every path goes to the function", () => {
		expect(vercel.rewrites).toEqual([
			{ source: "/(.*)", destination: "/api/index" },
		]);
	});

	test("the static output folder serves no file, so no path skips the function", () => {
		const output = join(root, vercel.outputDirectory ?? "public");
		const files = existsSync(output) ? readdirSync(output) : [];
		expect(files).toEqual([]);
	});
});

describe("relative imports in the deployed code", () => {
	const root = join(import.meta.dir, "..");
	const sources = ["api", "src"].flatMap((folder) =>
		readdirSync(join(root, folder))
			.filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
			.map((name) => join(folder, name)),
	);

	test("the deployed sources include the function and the handler", () => {
		expect(sources).toContain(join("api", "index.ts"));
		expect(sources).toContain(join("src", "handler.ts"));
		expect(sources).toContain(join("src", "proxy-page.ts"));
	});

	for (const file of sources) {
		test(`every relative import in ${file} ends in .js`, () => {
			const text = readFileSync(join(root, file), "utf8");
			const specifiers = [
				...text.matchAll(/\bfrom\s+["']([^"']+)["']/g),
				...text.matchAll(/\bimport\s*\(\s*["']([^"']+)["']/g),
				...text.matchAll(/^\s*import\s+["']([^"']+)["']/gm),
			].map((match) => match[1]);
			const relative = specifiers.filter((specifier) =>
				specifier.startsWith("."),
			);
			for (const specifier of relative) {
				expect(specifier).toEndWith(".js");
			}
		});
	}
});

import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
	createRequestHandler,
	PROXY_PAGE_PATH,
	parseFrameAncestors,
	proxyPageCsp,
	SECURITY_TXT_PATH,
} from "./handler";
import { PROXY_PAGE_HTML } from "./proxy-page";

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

	test("GET /proxy answers the proxy page as HTML", async () => {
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

describe("proxyPageCsp", () => {
	test("lists exactly the given origins in frame-ancestors", () => {
		const directives = cspDirectives(
			proxyPageCsp({ frameAncestors: ["http://localhost:3000"] }),
		);
		expect(directives.get("frame-ancestors")).toEqual([
			"http://localhost:3000",
		]);
	});

	test("never allows every site to frame the page", () => {
		const directives = cspDirectives(
			proxyPageCsp({ frameAncestors: DASHBOARDS }),
		);
		const ancestors = directives.get("frame-ancestors") ?? [];
		expect(ancestors).not.toContain("*");
		expect(ancestors).not.toContain("https:");
		expect(ancestors).not.toContain("http:");
	});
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
	]) {
		test(`GET ${path} is 404 with the host headers`, async () => {
			const response = get(path);
			expect(response.status).toBe(404);
			expectHostHeaders(response);
			const body = await response.text();
			expect(body).not.toContain("sandbox-proxy-ready");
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

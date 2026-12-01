// The built `dist/embed.js` in Chrome, on host pages that carry other scripts. Build first.
// `EMBED_DIST` points the harness at another build, for example `main`'s.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import {
	type Browser,
	type BrowserContext,
	chromium,
	type Page,
} from "playwright-core";

const DIST = resolve(
	process.env.EMBED_DIST ?? resolve(import.meta.dir, "../dist"),
);
const BUNDLE = resolve(DIST, "embed.js");
const BUNDLE_PATH = "/npm/chat/dist/embed.js";
const LOGO_PATH = "/assets/waniwani-logo.svg";
const TOKEN = "wwp_test";

// Shaped like the dashboard snippet's loader: it copies its attributes onto the bundle's tag,
// puts that tag in front of itself, and hands its `onload` to the bundle's `load` event.
const LOADER = `(function () {
  var self = document.currentScript;
  if (!self || !self.parentNode) return;
  var core = document.createElement("script");
  core.src = ${JSON.stringify(BUNDLE_PATH)};
  for (var i = 0; i < self.attributes.length; i++) {
    var a = self.attributes[i];
    if (a.name !== "src" && a.name !== "onload" && a.name !== "onerror") core.setAttribute(a.name, a.value);
  }
  if (!core.hasAttribute("defer") && !core.hasAttribute("async")) core.defer = true;
  var onload = self.onload;
  self.onload = null;
  if (typeof onload === "function") {
    core.addEventListener("load", function (event) { onload.call(self, event); });
  }
  self.parentNode.insertBefore(core, self);
  self.removeAttribute("data-token");
})();`;

const LOGO_SVG =
	'<svg xmlns="http://www.w3.org/2000/svg" width="72" height="10"><rect width="72" height="10"/></svg>';

let origin = "";
const api = () => `${origin}/api/mcp/chat`;

const THIRD_PARTY_EMBEDS =
	'<script src="/vendor/video-embed.js"></script><script src="/vendor/player-embed.js"></script>';
const TOKEN_CARRIER = (attrs = "") =>
	`<script src="/vendor/analytics.js" data-token="someone-else"${attrs}></script>`;

type Shape = { head?: string; main?: string; body?: string };

const html = ({ head = "", main = "", body = "" }: Shape) =>
	`<!doctype html><html lang="en" data-api="${api()}"><head><meta charset="utf-8">${head}</head><body><header>Header</header><main>${main}</main><footer>Footer</footer>${body}</body></html>`;

const attrs = (values: Record<string, string>) =>
	Object.entries(values)
		.map(([name, value]) => ` ${name}="${value}"`)
		.join("");

// The host page adds the tag with JavaScript and starts the chat from `onload`.
const injectScript = (
	src: string,
	values: Record<string, string>,
	onload = `window.WaniWani.chat.init({ token: "${TOKEN}" });`,
) =>
	`<script>(function () {
  var s = document.createElement("script");
  s.src = ${JSON.stringify(src)};
  var a = ${JSON.stringify(values)};
  for (var k in a) s.setAttribute(k, a[k]);
  s.onload = function () { ${onload} };
  document.body.appendChild(s);
})();</script>`;

const floatingAttrs = (placeholder: string) => ({
	"data-api": api(),
	"data-mode": "floating",
	"data-placeholder": placeholder,
});

const fieldAttrs = () => ({
	...floatingAttrs("Field placeholder"),
	"data-hide-powered-by": "true",
	"data-css": "/custom.css",
});

const CASES: Record<string, () => Shape> = {
	"field-shape-loader-onload": () => ({
		head: THIRD_PARTY_EMBEDS,
		body: injectScript("/loader.js", fieldAttrs()),
	}),
	"embed-decoy-onload": () => ({
		head: '<script src="/vendor/video-embed.js"></script>',
		body: injectScript(BUNDLE_PATH, floatingAttrs("Own placeholder")),
	}),
	"token-decoy-onload": () => ({
		head: TOKEN_CARRIER(),
		body: injectScript(BUNDLE_PATH, floatingAttrs("Own placeholder")),
	}),
	"late-decoy-top-of-head": () => ({
		head: `<script>document.addEventListener("DOMContentLoaded", function () {
  var d = document.createElement("script");
  d.src = "/vendor/late-embed.js";
  var first = document.getElementsByTagName("script")[0];
  first.parentNode.insertBefore(d, first);
});</script>`,
		body: injectScript(BUNDLE_PATH, floatingAttrs("Own placeholder")),
	}),
	"destroy-then-init": () => ({
		head: THIRD_PARTY_EMBEDS,
		body: injectScript(
			"/loader.js",
			fieldAttrs(),
			`window.WaniWani.chat.init({ token: "${TOKEN}" });
  window.WaniWani.chat.destroy();
  window.WaniWani.chat.init({ token: "${TOKEN}" });`,
		),
	}),
	"static-bundle-then-inline-init": () => ({
		head: THIRD_PARTY_EMBEDS,
		body: `<script src="${BUNDLE_PATH}"${attrs(floatingAttrs("Static placeholder"))}></script><script>window.WaniWani.chat.init({ token: "${TOKEN}" });</script>`,
	}),
	"static-tag-sync": () => ({
		head: `<script src="${BUNDLE_PATH}" data-token="${TOKEN}"${attrs(floatingAttrs("Static placeholder"))}></script>`,
	}),
	"static-tag-async": () => ({
		body: `<script async src="${BUNDLE_PATH}" data-token="${TOKEN}"${attrs(floatingAttrs("Static placeholder"))}></script>`,
	}),
	"static-tag-defer": () => ({
		body: `<script defer src="${BUNDLE_PATH}" data-token="${TOKEN}"${attrs(floatingAttrs("Static placeholder"))}></script>`,
	}),
	"static-loader-tag": () => ({
		head: THIRD_PARTY_EMBEDS,
		body: `<script src="/loader.js" data-token="${TOKEN}"${attrs(floatingAttrs("Static placeholder"))}></script>`,
	}),
	"renamed-bundle-auto-init": () => ({
		head: THIRD_PARTY_EMBEDS,
		main: `<p>Before</p><script src="/static/chat.js" data-token="${TOKEN}" data-api="${api()}" data-mode="inline"></script><p>After</p>`,
	}),
	"react-ignores-host-script": () => ({
		head: TOKEN_CARRIER(' data-mode="floating" data-hide-powered-by="true"'),
		main: '<div id="react-root" style="height:600px"></div>',
		body: '<script src="/react.js"></script>',
	}),
};

const configTokens: string[] = [];
let reactBundle = "";
let server: ReturnType<typeof Bun.serve>;
let browser: Browser;
let context: BrowserContext;
const platformHits: string[] = [];

beforeAll(async () => {
	if (!existsSync(BUNDLE)) {
		throw new Error(
			`${BUNDLE} is missing. Run \`bun run --cwd packages/chat build\` first.`,
		);
	}
	const built = await Bun.build({
		entrypoints: [resolve(import.meta.dir, "react-entry.tsx")],
		target: "browser",
		// A classic <script>: as ESM output, a top-level `location` would
		// collide with `window.location`.
		format: "iife",
		define: {
			"process.env.NODE_ENV": '"production"',
			__WANIWANI_CHAT_VERSION__: '"e2e"',
		},
	});
	const [output] = built.outputs;
	if (!built.success || !output) {
		throw new Error(`React entry build failed: ${built.logs.join("\n")}`);
	}
	reactBundle = await output.text();

	const js = (body: string | Blob) =>
		new Response(body, {
			headers: { "content-type": "application/javascript; charset=utf-8" },
		});
	server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch(req) {
			const url = new URL(req.url);
			const path = url.pathname;
			if (path === BUNDLE_PATH || path === "/static/chat.js") {
				return js(Bun.file(BUNDLE));
			}
			if (path === "/loader.js") {
				return js(LOADER);
			}
			if (path === "/react.js") {
				return js(reactBundle);
			}
			if (path.startsWith("/vendor/")) {
				return js("/* third-party script */");
			}
			if (path === "/custom.css") {
				return new Response("[data-waniwani-chat]{--e2e-custom:1}", {
					headers: { "content-type": "text/css" },
				});
			}
			if (path === LOGO_PATH) {
				return new Response(LOGO_SVG, {
					headers: { "content-type": "image/svg+xml" },
				});
			}
			if (path === "/api/mcp/chat/config") {
				configTokens.push(
					(req.headers.get("authorization") ?? "").replace(/^Bearer /, ""),
				);
				return Response.json({});
			}
			const shape = CASES[url.searchParams.get("case") ?? ""];
			if (shape) {
				return new Response(html(shape()), {
					headers: { "content-type": "text/html" },
				});
			}
			return new Response("not found", { status: 404 });
		},
	});
	origin = `http://127.0.0.1:${server.port}`;

	browser = await chromium.launch({ channel: "chrome", headless: true });
	context = await browser.newContext({
		viewport: { width: 1280, height: 900 },
	});
	await context.route(/^https:\/\/([a-z0-9-]+\.)*waniwani\.ai\//, (route) => {
		platformHits.push(route.request().url());
		return route.abort();
	});
});

afterAll(async () => {
	await context?.close();
	await browser?.close();
	server?.stop(true);
});

type Probe = {
	surface: "floating" | "inline" | "none";
	placeholders: string[];
	logos: (string | null)[];
	stylesheets: string[];
	inlineInMain: boolean | null;
	scriptOrder: string[];
};

const probe = (page: Page): Promise<Probe> =>
	page.evaluate(() => {
		const roots = [...document.querySelectorAll("*")]
			.map((el) => el.shadowRoot)
			.filter((root) => root !== null);
		const all = (selector: string) => [
			...document.querySelectorAll(selector),
			...roots.flatMap((root) => [...root.querySelectorAll(selector)]),
		];
		const inline = document.querySelector("[data-waniwani-embed]");
		const floating = document.getElementById("waniwani-chat-embed");
		return {
			surface: inline ? "inline" : floating ? "floating" : "none",
			placeholders: all("textarea, input")
				.map((el) => el.getAttribute("placeholder") ?? "")
				.filter(Boolean),
			logos: all("[data-waniwani-logo]").map((el) => el.getAttribute("src")),
			stylesheets: all("link[rel=stylesheet]").map(
				(el) => el.getAttribute("href") ?? "",
			),
			inlineInMain: inline
				? (document.querySelector("main")?.contains(inline) ?? false)
				: null,
			scriptOrder: [...document.querySelectorAll("script[src]")].map(
				(el) => new URL(el.getAttribute("src") ?? "", location.href).pathname,
			),
		};
	});

async function openCase(name: string, placeholder?: string): Promise<Probe> {
	configTokens.length = 0;
	platformHits.length = 0;
	const page = await context.newPage();
	try {
		await page.goto(`${origin}/?case=${name}`);
		await page.waitForFunction(
			() =>
				document.getElementById("waniwani-chat-embed") !== null ||
				document.querySelector("[data-waniwani-chat]") !== null,
			undefined,
			{ timeout: 15_000 },
		);
		await page.evaluate(() => window.WaniWani?.chat?.open?.());
		// The input types its placeholder in, so wait for the whole string. A
		// build that misreads the tag never shows it, and the probe says why.
		if (placeholder) {
			await page
				.waitForFunction(
					(expected) =>
						[...document.querySelectorAll("*")].some((el) =>
							[
								...(el.shadowRoot ?? el).querySelectorAll("textarea, input"),
							].some((input) => input.getAttribute("placeholder") === expected),
						),
					placeholder,
					{ timeout: 8_000 },
				)
				.catch(() => undefined);
		} else {
			await page.waitForTimeout(1_000);
		}
		return await probe(page);
	} finally {
		await page.close();
	}
}

const ownLogo = () => `${origin}${LOGO_PATH}`;

describe("init() from onload reads the bundle's own tag", () => {
	test("third-party scripts whose src contains embed come before the loader and the bundle it injects", async () => {
		const result = await openCase(
			"field-shape-loader-onload",
			"Field placeholder",
		);

		expect(result.scriptOrder).toEqual([
			"/vendor/video-embed.js",
			"/vendor/player-embed.js",
			BUNDLE_PATH,
			"/loader.js",
		]);
		expect(result.surface).toBe("floating");
		expect(result.placeholders).toContain("Field placeholder");
		expect(result.logos).toEqual([]);
		expect(
			result.stylesheets.some((href) => href.endsWith("/custom.css")),
		).toBe(true);
		expect(configTokens).toContain(TOKEN);
		expect(platformHits).toEqual([]);
	});

	test("a third-party script whose src contains embed does not take the config", async () => {
		const result = await openCase("embed-decoy-onload", "Own placeholder");

		expect(result.surface).toBe("floating");
		expect(result.placeholders).toContain("Own placeholder");
		expect(result.logos).toEqual([ownLogo()]);
		expect(platformHits).toEqual([]);
	});

	test("a script that carries data-token does not take the config", async () => {
		const result = await openCase("token-decoy-onload", "Own placeholder");

		expect(result.surface).toBe("floating");
		expect(result.placeholders).toContain("Own placeholder");
		expect(configTokens).toContain(TOKEN);
		expect(configTokens).not.toContain("someone-else");
	});

	test("a script added later at the top of <head> does not take the config", async () => {
		const result = await openCase("late-decoy-top-of-head", "Own placeholder");

		expect(result.scriptOrder[0]).toBe("/vendor/late-embed.js");
		expect(result.surface).toBe("floating");
		expect(result.placeholders).toContain("Own placeholder");
	});

	test("destroy() then init() reads the same tag again", async () => {
		const result = await openCase("destroy-then-init", "Field placeholder");

		expect(result.surface).toBe("floating");
		expect(result.placeholders).toContain("Field placeholder");
		expect(result.logos).toEqual([]);
	});

	test("a host inline script that calls init() after a static bundle tag", async () => {
		const result = await openCase(
			"static-bundle-then-inline-init",
			"Static placeholder",
		);

		expect(result.surface).toBe("floating");
		expect(result.placeholders).toContain("Static placeholder");
	});
});

describe("a single static tag starts by itself", () => {
	for (const name of [
		"static-tag-sync",
		"static-tag-async",
		"static-tag-defer",
		"static-loader-tag",
	]) {
		test(name, async () => {
			const result = await openCase(name, "Static placeholder");

			expect(result.surface).toBe("floating");
			expect(result.placeholders).toContain("Static placeholder");
			expect(result.logos).toEqual([ownLogo()]);
			expect(configTokens).toContain(TOKEN);
			expect(platformHits).toEqual([]);
		});
	}

	test("a self-hosted bundle whose src has no embed in it mounts inline in place", async () => {
		const result = await openCase("renamed-bundle-auto-init");

		expect(result.surface).toBe("inline");
		expect(result.inlineInMain).toBe(true);
		expect(result.logos).toEqual([ownLogo()]);
	});
});

describe("React components", () => {
	test("WaniwaniChat ignores the data-* attributes of a script on the host page", async () => {
		const result = await openCase("react-ignores-host-script");

		expect(result.surface).toBe("none");
		expect(result.logos).toEqual([ownLogo()]);
		expect(configTokens).toContain(TOKEN);
		expect(configTokens).not.toContain("someone-else");
		expect(platformHits).toEqual([]);
	});
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { UIMessage, UIMessageChunk } from "ai";
import { readUIMessageStream } from "ai";
import { Window } from "happy-dom";

const win = new Window({
	url: "https://dash.example.test/conversations/c1",
	settings: { disableIframePageLoading: true },
});
const DOM_GLOBALS: ReadonlyArray<string> = [
	"document",
	"navigator",
	"HTMLElement",
	"HTMLDivElement",
	"MutationObserver",
	"IntersectionObserver",
	"ResizeObserver",
	"customElements",
	"Element",
	"Node",
	"Text",
	"Comment",
	"DocumentFragment",
	"Event",
	"CustomEvent",
	"HTMLFormElement",
	"HTMLInputElement",
	"HTMLTextAreaElement",
	"KeyboardEvent",
	"localStorage",
	"matchMedia",
	"requestAnimationFrame",
	"cancelAnimationFrame",
	"getComputedStyle",
];
for (const key of DOM_GLOBALS) {
	Reflect.set(globalThis, key, Reflect.get(win, key));
}
Reflect.set(globalThis, "window", win);
Reflect.set(win, "SyntaxError", SyntaxError);
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
type Root = ReturnType<typeof createRoot>;

const {
	McpAppFrame,
	READ_ONLY_ERROR,
	SANDBOX_PROXY_READY_METHOD,
	SANDBOX_RESOURCE_READY_METHOD,
	SANDBOXED_WIDGET_SANDBOX,
	sandboxOriginOf,
	widgetCspFromResourceJson,
	widgetHtmlFromResourceJson,
} = await import("./mcp-app-frame");
const { MessageList } = await import("./message-list");
const { ChatEmbed } = await import("../layouts/chat-embed");
const { I18nProvider } = await import("../i18n");
type McpAppFrameProps = import("./mcp-app-frame").McpAppFrameProps;

const SANDBOX_URL = "https://sandbox.example.test/proxy";
const SANDBOX_ORIGIN = "https://sandbox.example.test";
const ENDPOINT = "https://dash.example.test/api/mcp/resource";
const URI = "ui://acme/card.html";
const HTML = "<!doctype html><html><body><p>card widget</p></body></html>";
const PROXY_READY = "ui/notifications/sandbox-proxy-ready";
const RESOURCE_READY = "ui/notifications/sandbox-resource-ready";
const DIRECT_TOKENS = [
	"allow-forms",
	"allow-popups",
	"allow-popups-to-escape-sandbox",
	"allow-same-origin",
	"allow-scripts",
];

type Posted = { data: Record<string, unknown>; targetOrigin: unknown };
type ResourceFetch = {
	url: string;
	init: RequestInit | undefined;
	resolve: (response: Response) => void;
	reject: (error: unknown) => void;
};

let resourceFetches: ResourceFetch[] = [];
let otherFetches: string[] = [];
const originalFetch = globalThis.fetch;

let root: Root;
let container: HTMLElement;

beforeEach(() => {
	resourceFetches = [];
	otherFetches = [];
	globalThis.fetch = Object.assign(
		async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
			const url = typeof input === "string" ? input : String(input);
			if (url.includes("uri=")) {
				return new Promise<Response>((resolve, reject) => {
					resourceFetches.push({ url, init, resolve, reject });
				});
			}
			otherFetches.push(url);
			return Response.json({ tools: [] });
		},
		{ preconnect: () => {} },
	);
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => {
		root.unmount();
	});
	container.remove();
	globalThis.fetch = originalFetch;
});

/** A function that records its calls, typed like the callback it stands in for. */
function recorder<Args extends unknown[], Result>(
	impl: (...args: Args) => Result,
) {
	const calls: Args[] = [];
	const fn = (...args: Args): Result => {
		calls.push(args);
		return impl(...args);
	};
	return Object.assign(fn, { calls });
}

function toolResult() {
	return async (_params: {
		name: string;
		arguments: Record<string, unknown>;
	}) => ({
		content: [{ type: "text", text: "done" }],
	});
}

/** Reads `key` from a value posted across the frame boundary, whatever its shape. */
function field(value: unknown, key: string): unknown {
	return typeof value === "object" && value !== null
		? Reflect.get(value, key)
		: undefined;
}

function tokens(value: string | null | undefined): string[] {
	return (value ?? "")
		.split(/\s+/)
		.filter((token) => token.length > 0)
		.map((token) => token.toLowerCase())
		.sort();
}

async function flush() {
	await act(async () => {
		for (let i = 0; i < 5; i++) {
			await new Promise((resolve) => setTimeout(resolve, 0));
		}
	});
}

/**
 * happy-dom's frame window does not deliver `postMessage`, so a plain object
 * stands in as the frame's window: it records what the host posts and is the
 * `source` of what the test sends.
 */
function attachView(iframe: HTMLIFrameElement) {
	const posted: Posted[] = [];
	const view = {
		postMessage: (data: Record<string, unknown>, targetOrigin: unknown) => {
			posted.push({ data, targetOrigin });
		},
	};
	Object.defineProperty(iframe, "contentWindow", {
		configurable: true,
		get: () => view,
	});
	return { view, posted };
}

async function send(
	source: unknown,
	origin: string,
	data: Record<string, unknown>,
) {
	await act(async () => {
		const event = new win.MessageEvent("message", { data, origin });
		Object.defineProperty(event, "source", { value: source });
		win.dispatchEvent(event);
	});
}

function frame(): HTMLIFrameElement {
	const found = container.querySelector("iframe");
	if (!found) {
		throw new Error("no widget frame rendered");
	}
	return found;
}

const BASE_PROPS: McpAppFrameProps = {
	resourceUri: URI,
	toolInput: { city: "Paris" },
	toolResult: {
		content: [{ type: "text", text: "A card for Paris." }],
		_meta: { ui: { resourceUri: URI } },
	},
	resourceEndpoint: ENDPOINT,
};

async function renderFrame(props: Partial<McpAppFrameProps> = {}) {
	await act(async () => {
		root.render(createElement(McpAppFrame, { ...BASE_PROPS, ...props }));
	});
	const iframe = frame();
	const { view, posted } = attachView(iframe);
	const fromFrame = (data: Record<string, unknown>, origin = SANDBOX_ORIGIN) =>
		send(view, origin, data);
	return { iframe, view, posted, fromFrame };
}

function resourceReadies(posted: Posted[]): Posted[] {
	return posted.filter((p) => p.data.method === RESOURCE_READY);
}

function replyTo(posted: Posted[], id: unknown): Posted[] {
	return posted.filter((p) => p.data.id === id && p.data.method === undefined);
}

function proxyReady() {
	return { jsonrpc: "2.0", method: PROXY_READY, params: {} };
}

async function answerResource(index: number, response: Response) {
	const pending = resourceFetches[index];
	if (!pending) {
		throw new Error(`no resource fetch #${index}`);
	}
	pending.resolve(response);
	await flush();
}

/** Mounts a sandboxed frame and completes the proxy handshake. */
async function sandboxedAndLoaded(props: Partial<McpAppFrameProps> = {}) {
	const rendered = await renderFrame({ sandboxUrl: SANDBOX_URL, ...props });
	await answerResource(0, Response.json({ uri: URI, html: HTML }));
	await rendered.fromFrame(proxyReady());
	expect(resourceReadies(rendered.posted)).toHaveLength(1);
	return rendered;
}

describe("sandbox helpers", () => {
	test("the method names are the proxy page's", () => {
		expect(SANDBOX_PROXY_READY_METHOD).toBe(PROXY_READY);
		expect(SANDBOX_RESOURCE_READY_METHOD).toBe(RESOURCE_READY);
	});

	test("the widget sandbox is allow-scripts allow-forms, never allow-same-origin", () => {
		expect(tokens(SANDBOXED_WIDGET_SANDBOX)).toEqual([
			"allow-forms",
			"allow-scripts",
		]);
	});

	test("READ_ONLY_ERROR is a JSON-RPC error object", () => {
		expect(Number.isInteger(READ_ONLY_ERROR.code)).toBe(true);
		expect(typeof READ_ONLY_ERROR.message).toBe("string");
		expect(READ_ONLY_ERROR.message.length).toBeGreaterThan(0);
	});

	const originCases: ReadonlyArray<readonly [string, string]> = [
		[SANDBOX_URL, SANDBOX_ORIGIN],
		[
			"https://sandbox.example.test:8443/proxy?v=2#x",
			"https://sandbox.example.test:8443",
		],
		["http://127.0.0.1:3999/proxy", "http://127.0.0.1:3999"],
		["https://SANDBOX.Example.TEST/proxy", SANDBOX_ORIGIN],
		["https://sandbox.example.test:443/proxy", SANDBOX_ORIGIN],
	];
	for (const [url, origin] of originCases) {
		test(`sandboxOriginOf(${url}) is ${origin}`, () => {
			expect(sandboxOriginOf(url)).toBe(origin);
		});
	}

	test("widgetHtmlFromResourceJson reads html from { uri, html }", () => {
		expect(widgetHtmlFromResourceJson({ uri: URI, html: HTML })).toBe(HTML);
		expect(
			widgetHtmlFromResourceJson({
				uri: URI,
				html: HTML,
				mimeType: "text/html",
			}),
		).toBe(HTML);
	});

	const notHtmlBodies: ReadonlyArray<readonly [string, unknown]> = [
		["null", null],
		["undefined", undefined],
		["a string", HTML],
		["a number", 42],
		["an array", [HTML]],
		["an object without html", { uri: URI }],
		["an empty object", {}],
		["html as a number", { uri: URI, html: 5 }],
		["html as null", { uri: URI, html: null }],
		["html as an object", { uri: URI, html: { text: HTML } }],
		["html as an array", { uri: URI, html: [HTML] }],
	];
	for (const [label, body] of notHtmlBodies) {
		test(`widgetHtmlFromResourceJson gives no HTML for ${label}`, () => {
			expect(widgetHtmlFromResourceJson(body)).toBeUndefined();
		});
	}
});

describe("McpAppFrame with sandboxUrl: the outer frame", () => {
	test("src is exactly the sandbox URL", async () => {
		const { iframe } = await renderFrame({ sandboxUrl: SANDBOX_URL });
		expect(iframe.getAttribute("src")).toBe(SANDBOX_URL);
	});

	test("src stays exactly a sandbox URL that already has a query", async () => {
		const url = "https://sandbox.example.test/proxy?v=2";
		const { iframe } = await renderFrame({ sandboxUrl: url });
		expect(iframe.getAttribute("src")).toBe(url);
	});

	test("the outer sandbox is allow-scripts allow-same-origin allow-forms", async () => {
		const { iframe } = await renderFrame({ sandboxUrl: SANDBOX_URL });
		expect(tokens(iframe.getAttribute("sandbox"))).toEqual([
			"allow-forms",
			"allow-same-origin",
			"allow-scripts",
		]);
	});

	test("the frame sends no referrer", async () => {
		const { iframe } = await renderFrame({ sandboxUrl: SANDBOX_URL });
		expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
	});

	test("the frame is never reloaded with a retry query when no handshake comes", async () => {
		const { iframe } = await renderFrame({ sandboxUrl: SANDBOX_URL });
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 3300));
		});
		expect(frame().getAttribute("src")).toBe(SANDBOX_URL);
		expect(iframe.src).toBe(SANDBOX_URL);
	});
});

describe("McpAppFrame with sandboxUrl: the resource fetch", () => {
	test("fetches GET endpoint?uri= once, with the page's cookies", async () => {
		await renderFrame({ sandboxUrl: SANDBOX_URL });
		expect(resourceFetches).toHaveLength(1);
		expect(resourceFetches[0].url).toBe(
			`${ENDPOINT}?uri=${encodeURIComponent(URI)}`,
		);
		const init = resourceFetches[0].init;
		expect(init?.credentials).not.toBe("omit");
		expect((init?.method ?? "GET").toUpperCase()).toBe("GET");
	});

	test("appends &uri= when the endpoint already has a query", async () => {
		await renderFrame({
			sandboxUrl: SANDBOX_URL,
			resourceEndpoint: `${ENDPOINT}?environmentId=env_1`,
		});
		expect(resourceFetches.map((f) => f.url)).toEqual([
			`${ENDPOINT}?environmentId=env_1&uri=${encodeURIComponent(URI)}`,
		]);
	});

	test("without sandboxUrl nothing is fetched by the host", async () => {
		await renderFrame();
		expect(resourceFetches).toHaveLength(0);
	});
});

describe("McpAppFrame with sandboxUrl: the handshake", () => {
	test("fetch first, then proxy-ready: one resource-ready with the HTML", async () => {
		const { posted, fromFrame } = await renderFrame({
			sandboxUrl: SANDBOX_URL,
		});
		await answerResource(0, Response.json({ uri: URI, html: HTML }));
		expect(resourceReadies(posted)).toHaveLength(0);

		await fromFrame(proxyReady());

		const sent = resourceReadies(posted);
		expect(sent).toHaveLength(1);
		expect(sent[0].targetOrigin).toBe(SANDBOX_ORIGIN);
		const params = sent[0].data.params;
		expect(field(params, "html")).toBe(HTML);
		expect(tokens(String(field(params, "sandbox")))).toEqual([
			"allow-forms",
			"allow-scripts",
		]);
	});

	test("proxy-ready first, then fetch: one resource-ready with the HTML", async () => {
		const { posted, fromFrame } = await renderFrame({
			sandboxUrl: SANDBOX_URL,
		});
		await fromFrame(proxyReady());
		expect(resourceReadies(posted)).toHaveLength(0);

		await answerResource(0, Response.json({ uri: URI, html: HTML }));

		const sent = resourceReadies(posted);
		expect(sent).toHaveLength(1);
		expect(sent[0].targetOrigin).toBe(SANDBOX_ORIGIN);
		expect(field(sent[0].data.params, "html")).toBe(HTML);
	});

	test("repeated proxy-ready announcements send the HTML once", async () => {
		const { posted, fromFrame } = await renderFrame({
			sandboxUrl: SANDBOX_URL,
		});
		await fromFrame(proxyReady());
		await fromFrame(proxyReady());
		await fromFrame(proxyReady());
		await answerResource(0, Response.json({ uri: URI, html: HTML }));
		await fromFrame(proxyReady());
		await fromFrame(proxyReady());
		expect(resourceReadies(posted)).toHaveLength(1);
	});

	for (const origin of [
		"https://evil.example.test",
		"https://dash.example.test",
		"http://sandbox.example.test",
		"https://sandbox.example.test:8443",
		"https://sub.sandbox.example.test",
		"https://sandbox.example.test.evil.test",
		"null",
		"",
	]) {
		test(`a proxy-ready from origin "${origin}" gets no HTML`, async () => {
			const { posted, fromFrame } = await renderFrame({
				sandboxUrl: SANDBOX_URL,
			});
			await answerResource(0, Response.json({ uri: URI, html: HTML }));
			await fromFrame(proxyReady(), origin);
			expect(resourceReadies(posted)).toHaveLength(0);

			await fromFrame(proxyReady(), SANDBOX_ORIGIN);
			expect(resourceReadies(posted)).toHaveLength(1);
		});
	}

	test("a proxy-ready from the sandbox origin but another window gets no HTML", async () => {
		const { posted } = await renderFrame({ sandboxUrl: SANDBOX_URL });
		await answerResource(0, Response.json({ uri: URI, html: HTML }));
		const stranger = { postMessage: recorder((..._args: unknown[]) => {}) };
		await send(stranger, SANDBOX_ORIGIN, proxyReady());
		await send(null, SANDBOX_ORIGIN, proxyReady());
		await send(win, SANDBOX_ORIGIN, proxyReady());
		expect(resourceReadies(posted)).toHaveLength(0);
		expect(stranger.postMessage.calls).toHaveLength(0);
	});

	for (const status of [204, 301, 400, 401, 403, 404, 500, 503]) {
		test(`a ${status} answer sends no HTML, even with an html body`, async () => {
			const { posted, fromFrame } = await renderFrame({
				sandboxUrl: SANDBOX_URL,
			});
			await fromFrame(proxyReady());
			await answerResource(
				0,
				new Response(
					status === 204 ? null : JSON.stringify({ uri: URI, html: HTML }),
					{
						status,
						headers: { "Content-Type": "application/json" },
					},
				),
			);
			await fromFrame(proxyReady());
			expect(resourceReadies(posted)).toHaveLength(0);
			expect(JSON.stringify(posted)).not.toContain("card widget");
		});
	}

	test("a body that is not JSON sends no HTML", async () => {
		const { posted, fromFrame } = await renderFrame({
			sandboxUrl: SANDBOX_URL,
		});
		await fromFrame(proxyReady());
		await answerResource(
			0,
			new Response(HTML, {
				status: 200,
				headers: { "Content-Type": "text/html" },
			}),
		);
		await fromFrame(proxyReady());
		expect(resourceReadies(posted)).toHaveLength(0);
	});

	const badJsonAnswers: ReadonlyArray<readonly [string, unknown]> = [
		["html as a number", { uri: URI, html: 5 }],
		["html as null", { uri: URI, html: null }],
		["no html", { uri: URI }],
		["an array", [HTML]],
		["a JSON string", HTML],
		["JSON null", null],
	];
	for (const [label, body] of badJsonAnswers) {
		test(`a JSON answer with ${label} sends no HTML`, async () => {
			const { posted, fromFrame } = await renderFrame({
				sandboxUrl: SANDBOX_URL,
			});
			await fromFrame(proxyReady());
			await answerResource(0, Response.json(body));
			await fromFrame(proxyReady());
			expect(resourceReadies(posted)).toHaveLength(0);
		});
	}

	test("a network error sends no HTML and leaves the frame mounted", async () => {
		const { posted, fromFrame } = await renderFrame({
			sandboxUrl: SANDBOX_URL,
		});
		await fromFrame(proxyReady());
		resourceFetches[0].reject(new TypeError("Failed to fetch"));
		await flush();
		expect(resourceReadies(posted)).toHaveLength(0);
		expect(frame().getAttribute("src")).toBe(SANDBOX_URL);
	});

	test("an answer that lands after unmount posts nothing", async () => {
		const { posted, fromFrame } = await renderFrame({
			sandboxUrl: SANDBOX_URL,
		});
		await fromFrame(proxyReady());
		act(() => {
			root.unmount();
		});
		resourceFetches[0].resolve(Response.json({ uri: URI, html: HTML }));
		await flush();
		expect(resourceReadies(posted)).toHaveLength(0);
		root = createRoot(container);
	});

	test("a new resourceUri never gets the old widget's HTML", async () => {
		const first = await renderFrame({ sandboxUrl: SANDBOX_URL });
		const NEXT_URI = "ui://acme/next.html";
		const NEXT_HTML = "<p>next widget</p>";

		await act(async () => {
			root.render(
				createElement(McpAppFrame, {
					...BASE_PROPS,
					sandboxUrl: SANDBOX_URL,
					resourceUri: NEXT_URI,
				}),
			);
		});
		const second = attachView(frame());
		expect(frame().getAttribute("src")).toBe(SANDBOX_URL);
		expect(resourceFetches.map((f) => f.url)).toEqual([
			`${ENDPOINT}?uri=${encodeURIComponent(URI)}`,
			`${ENDPOINT}?uri=${encodeURIComponent(NEXT_URI)}`,
		]);

		await send(second.view, SANDBOX_ORIGIN, proxyReady());
		await answerResource(0, Response.json({ uri: URI, html: HTML }));
		expect(resourceReadies(second.posted)).toHaveLength(0);
		expect(resourceReadies(first.posted)).toHaveLength(0);

		await answerResource(1, Response.json({ uri: NEXT_URI, html: NEXT_HTML }));
		const sent = resourceReadies(second.posted);
		expect(sent).toHaveLength(1);
		expect(field(sent[0].data.params, "html")).toBe(NEXT_HTML);
		expect(JSON.stringify(second.posted)).not.toContain("card widget");
	});

	test("a new sandboxUrl trusts only the new origin and posts only to it", async () => {
		const first = await renderFrame({ sandboxUrl: SANDBOX_URL });
		const NEXT_URL = "https://sandbox-two.example.test/proxy";
		const NEXT_ORIGIN = "https://sandbox-two.example.test";

		await act(async () => {
			root.render(
				createElement(McpAppFrame, { ...BASE_PROPS, sandboxUrl: NEXT_URL }),
			);
		});
		expect(frame().getAttribute("src")).toBe(NEXT_URL);
		const second = attachView(frame());
		const latest = resourceFetches[resourceFetches.length - 1];
		latest.resolve(Response.json({ uri: URI, html: HTML }));
		await flush();

		await send(second.view, SANDBOX_ORIGIN, proxyReady());
		expect(resourceReadies(second.posted)).toHaveLength(0);

		await send(second.view, NEXT_ORIGIN, proxyReady());
		const sent = resourceReadies(second.posted);
		expect(sent).toHaveLength(1);
		expect(sent[0].targetOrigin).toBe(NEXT_ORIGIN);
		expect(resourceReadies(first.posted)).toHaveLength(0);
	});
});

describe("McpAppFrame with sandboxUrl: origins", () => {
	test("every message the host posts targets the sandbox origin, never *", async () => {
		const onCallTool = recorder(toolResult());
		const { posted, fromFrame } = await sandboxedAndLoaded({
			onCallTool,
			onOpenLink: () => {},
			onFollowUp: () => {},
		});
		await fromFrame({
			jsonrpc: "2.0",
			id: 1,
			method: "ui/initialize",
			params: { protocolVersion: "2026-01-26" },
		});
		await fromFrame({ jsonrpc: "2.0", method: "ui/notifications/initialized" });
		await fromFrame({ jsonrpc: "2.0", id: 2, method: "ping" });
		await fromFrame({
			jsonrpc: "2.0",
			id: 3,
			method: "ui/open-link",
			params: { url: "https://partner.example.test/a" },
		});
		await fromFrame({
			jsonrpc: "2.0",
			id: 4,
			method: "ui/request-display-mode",
			params: { mode: "fullscreen" },
		});
		await fromFrame({
			jsonrpc: "2.0",
			id: 5,
			method: "ui/update-model-context",
			params: { content: [{ type: "text", text: "ctx" }] },
		});
		await fromFrame({
			jsonrpc: "2.0",
			id: 6,
			method: "tools/call",
			params: { name: "lookup", arguments: {} },
		});
		await fromFrame({
			jsonrpc: "2.0",
			id: 7,
			method: "ui/message",
			params: { role: "user", content: [] },
		});
		await fromFrame({ jsonrpc: "2.0", id: 8, method: "ui/resource-teardown" });
		await flush();
		await act(async () => {
			root.render(
				createElement(McpAppFrame, {
					...BASE_PROPS,
					sandboxUrl: SANDBOX_URL,
					onCallTool,
					isDark: true,
				}),
			);
		});

		const methods = posted.map(
			(p) => p.data.method ?? `reply:${String(p.data.id)}`,
		);
		expect(methods).toContain("ui/notifications/tool-input");
		expect(methods).toContain("ui/notifications/tool-result");
		expect(methods).toContain("ui/notifications/host-context-changed");
		for (const id of [1, 2, 3, 4, 5, 6, 7, 8]) {
			expect(replyTo(posted, id).length).toBeGreaterThanOrEqual(1);
		}
		for (const message of posted) {
			expect(message.targetOrigin).toBe(SANDBOX_ORIGIN);
		}
	});

	for (const origin of [
		"https://evil.example.test",
		"https://dash.example.test",
		"http://sandbox.example.test",
		"null",
	]) {
		test(`requests from origin "${origin}" are ignored`, async () => {
			const onCallTool = recorder(toolResult());
			const onFollowUp = recorder((..._args: unknown[]) => {});
			const onOpenLink = recorder((..._args: unknown[]) => {});
			const { posted, fromFrame } = await sandboxedAndLoaded({
				onCallTool,
				onFollowUp,
				onOpenLink,
			});
			const before = posted.length;

			await fromFrame(
				{ jsonrpc: "2.0", id: 1, method: "ui/initialize" },
				origin,
			);
			await fromFrame({ jsonrpc: "2.0", id: 2, method: "ping" }, origin);
			await fromFrame(
				{
					jsonrpc: "2.0",
					id: 3,
					method: "tools/call",
					params: { name: "book", arguments: {} },
				},
				origin,
			);
			await fromFrame(
				{
					jsonrpc: "2.0",
					id: 4,
					method: "ui/message",
					params: { role: "user", content: [{ type: "text", text: "hi" }] },
				},
				origin,
			);
			await fromFrame(
				{
					jsonrpc: "2.0",
					id: 5,
					method: "ui/open-link",
					params: { url: "https://partner.example.test/" },
				},
				origin,
			);
			await flush();

			expect(posted.length).toBe(before);
			expect(onCallTool.calls).toHaveLength(0);
			expect(onFollowUp.calls).toHaveLength(0);
			expect(onOpenLink.calls).toHaveLength(0);

			await fromFrame({ jsonrpc: "2.0", id: 9, method: "ping" });
			expect(replyTo(posted, 9)).toHaveLength(1);
		});
	}

	test("requests from the sandbox origin but another window are ignored", async () => {
		const onCallTool = recorder(toolResult());
		const { posted } = await sandboxedAndLoaded({ onCallTool });
		const before = posted.length;
		const stranger = { postMessage: recorder((..._args: unknown[]) => {}) };
		await send(stranger, SANDBOX_ORIGIN, {
			jsonrpc: "2.0",
			id: 1,
			method: "ui/initialize",
		});
		await send(stranger, SANDBOX_ORIGIN, {
			jsonrpc: "2.0",
			id: 2,
			method: "tools/call",
			params: { name: "book" },
		});
		await flush();
		expect(posted.length).toBe(before);
		expect(onCallTool.calls).toHaveLength(0);
		expect(stranger.postMessage.calls).toHaveLength(0);
	});
});

describe("McpAppFrame readOnly", () => {
	const modes: ReadonlyArray<"sandboxed" | "direct"> = ["sandboxed", "direct"];
	for (const mode of modes) {
		async function mount(props: Partial<McpAppFrameProps>) {
			if (mode === "sandboxed") {
				return sandboxedAndLoaded(props);
			}
			const rendered = await renderFrame(props);
			return {
				...rendered,
				fromFrame: (data: Record<string, unknown>) =>
					send(rendered.view, "https://dash.example.test", data),
			};
		}

		test(`${mode}: tools/call is refused with an error and never reaches the handler`, async () => {
			const onCallTool = recorder(toolResult());
			const onFollowUp = recorder((..._args: unknown[]) => {});
			const { posted, fromFrame } = await mount({
				readOnly: true,
				onCallTool,
				onFollowUp,
			});
			await fromFrame({
				jsonrpc: "2.0",
				id: 11,
				method: "tools/call",
				params: { name: "book", arguments: { slot: "9am" } },
			});
			await act(async () => {
				await new Promise((resolve) => setTimeout(resolve, 600));
			});

			const replies = replyTo(posted, 11);
			expect(replies).toHaveLength(1);
			expect(replies[0].data.jsonrpc).toBe("2.0");
			expect(replies[0].data).not.toHaveProperty("result");
			const error = replies[0].data.error;
			expect(typeof field(error, "code")).toBe("number");
			expect(typeof field(error, "message")).toBe("string");
			expect(onCallTool.calls).toHaveLength(0);
			expect(onFollowUp.calls).toHaveLength(0);
		});

		test(`${mode}: ui/message is refused with an error and sends nothing`, async () => {
			const onFollowUp = recorder((..._args: unknown[]) => {});
			const { posted, fromFrame } = await mount({ readOnly: true, onFollowUp });
			await fromFrame({
				jsonrpc: "2.0",
				id: 12,
				method: "ui/message",
				params: { role: "user", content: [{ type: "text", text: "book it" }] },
			});
			const replies = replyTo(posted, 12);
			expect(replies).toHaveLength(1);
			expect(replies[0].data).not.toHaveProperty("result");
			expect(replies[0].data).toHaveProperty("error");
			expect(onFollowUp.calls).toHaveLength(0);
		});

		test(`${mode}: a request with id 0 is refused with id 0`, async () => {
			const onCallTool = recorder(toolResult());
			const { posted, fromFrame } = await mount({ readOnly: true, onCallTool });
			await fromFrame({
				jsonrpc: "2.0",
				id: 0,
				method: "tools/call",
				params: { name: "book" },
			});
			const replies = replyTo(posted, 0);
			expect(replies).toHaveLength(1);
			expect(replies[0].data).toHaveProperty("error");
			expect(onCallTool.calls).toHaveLength(0);
		});

		test(`${mode}: links still open`, async () => {
			const onOpenLink = recorder((_url: string) => {});
			const { posted, fromFrame } = await mount({ readOnly: true, onOpenLink });
			await fromFrame({
				jsonrpc: "2.0",
				id: 13,
				method: "ui/open-link",
				params: { url: "https://partner.example.test/depot?id=4" },
			});
			expect(onOpenLink.calls).toHaveLength(1);
			expect(onOpenLink.calls[0]).toEqual([
				"https://partner.example.test/depot?id=4",
			]);
			const replies = replyTo(posted, 13);
			expect(replies).toHaveLength(1);
			expect(replies[0].data).not.toHaveProperty("error");
		});
	}

	test("without readOnly, tools/call reaches the handler and its result comes back", async () => {
		const onCallTool = recorder(toolResult());
		const { posted, fromFrame } = await sandboxedAndLoaded({ onCallTool });
		await fromFrame({
			jsonrpc: "2.0",
			id: 21,
			method: "tools/call",
			params: { name: "book", arguments: {} },
		});
		await flush();
		expect(onCallTool.calls).toHaveLength(1);
		const replies = replyTo(posted, 21);
		expect(replies).toHaveLength(1);
		expect(replies[0].data).toHaveProperty("result");
	});

	test("turning readOnly on after mount refuses the next tools/call", async () => {
		const onCallTool = recorder(toolResult());
		const { posted, fromFrame } = await sandboxedAndLoaded({ onCallTool });
		await act(async () => {
			root.render(
				createElement(McpAppFrame, {
					...BASE_PROPS,
					sandboxUrl: SANDBOX_URL,
					onCallTool,
					readOnly: true,
				}),
			);
		});
		await fromFrame({
			jsonrpc: "2.0",
			id: 22,
			method: "tools/call",
			params: { name: "book" },
		});
		await flush();
		expect(onCallTool.calls).toHaveLength(0);
		expect(replyTo(posted, 22)[0]?.data).toHaveProperty("error");
	});
});

describe("McpAppFrame: the locale in the host context", () => {
	const browserLanguage = navigator.language;

	function setBrowserLanguage(language: string) {
		Object.defineProperty(navigator, "language", {
			value: language,
			configurable: true,
		});
	}

	afterEach(() => setBrowserLanguage(browserLanguage));

	/** Mounts the frame in a chat whose `locale` is `chatLocale`, or outside one. */
	async function mount(chatLocale?: string | null) {
		const card = createElement(McpAppFrame, BASE_PROPS);
		await act(async () => {
			root.render(
				chatLocale === null
					? card
					: createElement(I18nProvider, { locale: chatLocale, children: card }),
			);
		});
	}

	async function initializedLocale(chatLocale?: string | null) {
		await mount(chatLocale);
		const { view, posted } = attachView(frame());
		await send(view, "", { jsonrpc: "2.0", id: 1, method: "ui/initialize" });
		return Reflect.get(
			Object(
				Reflect.get(Object(replyTo(posted, 1)[0]?.data.result), "hostContext"),
			),
			"locale",
		);
	}

	test("is the browser's language, region included", async () => {
		setBrowserLanguage("fr-CA");
		expect(await initializedLocale()).toBe("fr-CA");
	});

	test("is the browser's language when the chat has no text in it", async () => {
		setBrowserLanguage("pt-BR");
		expect(await initializedLocale()).toBe("pt-BR");
	});

	test("is the locale the page sets on the chat, over the browser's", async () => {
		setBrowserLanguage("en-US");
		expect(await initializedLocale("fr")).toBe("fr");
	});

	test("is the browser's language outside a chat", async () => {
		setBrowserLanguage("es-ES");
		expect(await initializedLocale(null)).toBe("es-ES");
	});

	test("a new chat locale reaches a card on screen", async () => {
		await mount("en");
		const { view, posted } = attachView(frame());
		await send(view, "", { jsonrpc: "2.0", id: 1, method: "ui/initialize" });
		await send(view, "", {
			jsonrpc: "2.0",
			method: "ui/notifications/initialized",
		});
		await mount("fr");
		const changes = posted.filter(
			(p) => p.data.method === "ui/notifications/host-context-changed",
		);
		expect(changes.at(-1)?.data.params).toEqual({
			theme: "light",
			locale: "fr",
		});
	});
});

describe("McpAppFrame without sandboxUrl is unchanged", () => {
	const ELSEWHERE = "https://elsewhere.example.test";

	test("loads the resource URL directly with the old sandbox and no referrer policy", async () => {
		const { iframe } = await renderFrame();
		expect(iframe.getAttribute("src")).toBe(
			`${ENDPOINT}?uri=${encodeURIComponent(URI)}`,
		);
		expect(tokens(iframe.getAttribute("sandbox"))).toEqual(DIRECT_TOKENS);
		expect(iframe.getAttribute("referrerpolicy")).toBeNull();
	});

	test("replies go to * and requests from any origin are answered", async () => {
		const { posted, view } = await renderFrame();
		await send(view, ELSEWHERE, {
			jsonrpc: "2.0",
			id: 1,
			method: "ui/initialize",
		});
		await send(view, "", { jsonrpc: "2.0", id: 2, method: "ping" });
		expect(replyTo(posted, 1)).toHaveLength(1);
		expect(replyTo(posted, 2)).toHaveLength(1);
		for (const message of posted) {
			expect(message.targetOrigin).toBe("*");
		}
	});

	test("a proxy-ready message gets no resource-ready", async () => {
		const { posted, view } = await renderFrame();
		await send(view, ELSEWHERE, proxyReady());
		await flush();
		expect(resourceReadies(posted)).toHaveLength(0);
	});

	test("the handshake retry still reloads the frame with _retry", async () => {
		const { iframe } = await renderFrame();
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 3300));
		});
		const src = new URL(iframe.src);
		expect(src.searchParams.get("_retry")).toBe("1");
		expect(src.searchParams.get("uri")).toBe(URI);
	});

	test("an empty sandboxUrl behaves as no sandboxUrl", async () => {
		const { iframe } = await renderFrame({ sandboxUrl: "" });
		expect(iframe.getAttribute("src")).toBe(
			`${ENDPOINT}?uri=${encodeURIComponent(URI)}`,
		);
		expect(tokens(iframe.getAttribute("sandbox"))).toEqual(DIRECT_TOKENS);
	});
});

/** The assistant message AI SDK builds from `chunks`, as `useChat` holds it once the stream ends. */
async function assistantFrom(chunks: UIMessageChunk[]): Promise<UIMessage> {
	const stream = new ReadableStream<UIMessageChunk>({
		start(controller) {
			for (const chunk of chunks) {
				controller.enqueue(chunk);
			}
			controller.close();
		},
	});
	let last: UIMessage | undefined;
	for await (const message of readUIMessageStream({ stream })) {
		last = message;
	}
	if (!last) {
		throw new Error("the stream built no message");
	}
	return last;
}

const CARD_METADATA = {
	clientName: "acme-mcp",
	toolName: "show_card",
	title: "Show card",
	app: { resourceUri: URI, mimeType: "text/html;profile=mcp-app" },
};

async function widgetConversation(): Promise<UIMessage[]> {
	const assistant = await assistantFrom([
		{ type: "start", messageId: "a1" },
		{ type: "start-step" },
		{
			type: "tool-input-available",
			toolCallId: "call_1",
			toolName: "show_card",
			dynamic: true,
			input: { city: "Paris" },
			toolMetadata: CARD_METADATA,
		},
		{
			type: "tool-output-available",
			toolCallId: "call_1",
			dynamic: true,
			output: {
				content: [{ type: "text", text: "A card for Paris." }],
				_meta: { ui: { resourceUri: URI } },
			},
			toolMetadata: CARD_METADATA,
		},
		{ type: "finish-step" },
		{ type: "finish", finishReason: "stop" },
	]);
	return [
		{
			id: "u1",
			role: "user",
			parts: [{ type: "text", text: "show me a card" }],
		},
		assistant,
	];
}

async function waitForFrame(): Promise<HTMLIFrameElement> {
	const deadline = Date.now() + 2000;
	while (!container.querySelector("iframe")) {
		if (Date.now() > deadline) {
			throw new Error("no widget frame rendered");
		}
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 5));
		});
	}
	return frame();
}

describe("MessageList passes sandboxUrl and readOnly to the widget frame", () => {
	test("the widget loads the sandbox URL and refuses tools/call when read-only", async () => {
		const messages = await widgetConversation();
		const onCallTool = recorder(toolResult());
		await act(async () => {
			root.render(
				createElement(MessageList, {
					messages,
					status: "ready",
					resourceEndpoint: ENDPOINT,
					sandboxUrl: SANDBOX_URL,
					readOnly: true,
					onCallTool,
				}),
			);
		});
		const iframe = await waitForFrame();
		expect(iframe.getAttribute("src")).toBe(SANDBOX_URL);
		const { view, posted } = attachView(iframe);
		await send(view, SANDBOX_ORIGIN, {
			jsonrpc: "2.0",
			id: 31,
			method: "tools/call",
			params: { name: "book" },
		});
		await flush();
		expect(onCallTool.calls).toHaveLength(0);
		expect(replyTo(posted, 31)[0]?.data).toHaveProperty("error");
	});

	test("without sandboxUrl the widget loads the resource URL", async () => {
		const messages = await widgetConversation();
		await act(async () => {
			root.render(
				createElement(MessageList, {
					messages,
					status: "ready",
					resourceEndpoint: ENDPOINT,
				}),
			);
		});
		const iframe = await waitForFrame();
		expect(iframe.getAttribute("src")).toBe(
			`${ENDPOINT}?uri=${encodeURIComponent(URI)}`,
		);
		expect(resourceFetches).toHaveLength(0);
	});
});

describe("ChatEmbed passes mcp.sandboxUrl and readOnly to the widget frame", () => {
	async function renderEmbed(props: Record<string, unknown>) {
		const messages = await widgetConversation();
		await act(async () => {
			root.render(
				createElement(ChatEmbed, {
					api: "https://dash.example.test/api/chat",
					skipRemoteConfig: true,
					enableThreadHistory: false,
					initialMessages: messages,
					...props,
				}),
			);
		});
		return waitForFrame();
	}

	test("a read-only embed with a sandboxUrl loads the proxy page and refuses ui/message and tools/call", async () => {
		const onCallTool = recorder(toolResult());
		const iframe = await renderEmbed({
			readOnly: true,
			mcp: {
				resourceEndpoint: ENDPOINT,
				sandboxUrl: SANDBOX_URL,
				onCallTool,
			},
		});
		expect(iframe.getAttribute("src")).toBe(SANDBOX_URL);
		expect(tokens(iframe.getAttribute("sandbox"))).toEqual([
			"allow-forms",
			"allow-same-origin",
			"allow-scripts",
		]);
		const sentTurns = otherFetches.filter((url) => url.includes("/api/chat"));

		const { view, posted } = attachView(iframe);
		await send(view, SANDBOX_ORIGIN, proxyReady());
		await answerResource(0, Response.json({ uri: URI, html: HTML }));
		expect(resourceReadies(posted)).toHaveLength(1);
		expect(resourceReadies(posted)[0].targetOrigin).toBe(SANDBOX_ORIGIN);

		await send(view, SANDBOX_ORIGIN, {
			jsonrpc: "2.0",
			id: 41,
			method: "tools/call",
			params: { name: "book", arguments: {} },
		});
		await send(view, SANDBOX_ORIGIN, {
			jsonrpc: "2.0",
			id: 42,
			method: "ui/message",
			params: { role: "user", content: [{ type: "text", text: "book it" }] },
		});
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 600));
		});

		expect(replyTo(posted, 41)[0]?.data).toHaveProperty("error");
		expect(replyTo(posted, 42)[0]?.data).toHaveProperty("error");
		expect(onCallTool.calls).toHaveLength(0);
		expect(otherFetches.filter((url) => url.includes("/api/chat"))).toEqual(
			sentTurns,
		);
	});

	test("an embed without sandboxUrl loads the resource URL directly", async () => {
		const iframe = await renderEmbed({ mcp: { resourceEndpoint: ENDPOINT } });
		expect(iframe.getAttribute("src")).toBe(
			`${ENDPOINT}?uri=${encodeURIComponent(URI)}`,
		);
		expect(tokens(iframe.getAttribute("sandbox"))).toEqual(DIRECT_TOKENS);
		expect(resourceFetches).toHaveLength(0);
	});
});

describe("widgetCspFromResourceJson", () => {
	const DECLARED = {
		connectDomains: ["https://api.example.test", "wss://live.example.test"],
		resourceDomains: ["https://cdn.example.test"],
		frameDomains: ["https://embed.example.test"],
		baseUriDomains: ["https://base.example.test"],
	};

	test("reads the four lists from { uri, html, csp }", () => {
		expect(
			widgetCspFromResourceJson({ uri: URI, html: HTML, csp: DECLARED }),
		).toEqual(DECLARED);
	});

	test("reads csp even when the body has no html", () => {
		expect(widgetCspFromResourceJson({ csp: DECLARED })).toEqual(DECLARED);
	});

	test("keeps one list when only one is declared", () => {
		expect(
			widgetCspFromResourceJson({
				uri: URI,
				html: HTML,
				csp: { connectDomains: ["https://api.example.test"] },
			}),
		).toEqual({ connectDomains: ["https://api.example.test"] });
	});

	test("an empty csp object is still a csp", () => {
		expect(
			widgetCspFromResourceJson({ uri: URI, html: HTML, csp: {} }),
		).toEqual({});
	});

	test("keeps only the string entries of each list, in order", () => {
		const result = widgetCspFromResourceJson({
			uri: URI,
			html: HTML,
			csp: {
				connectDomains: [
					"https://a.example.test",
					1,
					null,
					{ url: "https://x.example.test" },
					["https://y.example.test"],
					true,
					"https://b.example.test",
				],
				resourceDomains: [undefined, "https://cdn.example.test"],
				frameDomains: [42],
				baseUriDomains: [],
			},
		});
		expect(result).toEqual({
			connectDomains: ["https://a.example.test", "https://b.example.test"],
			resourceDomains: ["https://cdn.example.test"],
			frameDomains: [],
			baseUriDomains: [],
		});
	});

	test("string entries pass unchanged: the proxy page filters them", () => {
		expect(
			widgetCspFromResourceJson({
				csp: { connectDomains: ["*", "'self'", " https://a.example.test "] },
			}),
		).toEqual({ connectDomains: ["*", "'self'", " https://a.example.test "] });
	});

	test("keys other than the four lists are dropped", () => {
		const result = widgetCspFromResourceJson({
			uri: URI,
			html: HTML,
			csp: {
				connectDomains: ["https://api.example.test"],
				scriptDomains: ["https://evil.example.test"],
				"default-src": ["*"],
				redirectDomains: ["https://r.example.test"],
			},
		});
		expect(result).toEqual({ connectDomains: ["https://api.example.test"] });
	});

	for (const [label, list] of [
		["a string", "https://api.example.test"],
		["null", null],
		["a number", 3],
		["an object", { 0: "https://api.example.test", length: 1 }],
	] satisfies Array<[string, unknown]>) {
		test(`a list that is ${label} is not kept`, () => {
			const result = widgetCspFromResourceJson({
				uri: URI,
				html: HTML,
				csp: {
					connectDomains: list,
					resourceDomains: ["https://cdn.example.test"],
				},
			});
			const connect: unknown = result?.connectDomains;
			expect(connect === undefined || Array.isArray(connect)).toBe(true);
			expect(JSON.stringify(connect ?? [])).not.toContain("api.example.test");
			expect(result?.resourceDomains).toEqual(["https://cdn.example.test"]);
		});
	}

	const noCsp: ReadonlyArray<readonly [string, unknown]> = [
		["null", null],
		["undefined", undefined],
		[
			"a string",
			JSON.stringify({ csp: { connectDomains: ["https://a.test"] } }),
		],
		["a number", 42],
		["a body without csp", { uri: URI, html: HTML }],
		["csp as null", { uri: URI, html: HTML, csp: null }],
		["csp as undefined", { uri: URI, html: HTML, csp: undefined }],
		["csp as a CSP string", { uri: URI, html: HTML, csp: "connect-src *" }],
		["csp as a number", { uri: URI, html: HTML, csp: 1 }],
		["csp as false", { uri: URI, html: HTML, csp: false }],
		["csp as true", { uri: URI, html: HTML, csp: true }],
	];
	for (const [label, body] of noCsp) {
		test(`gives no csp for ${label}`, () => {
			expect(widgetCspFromResourceJson(body)).toBeUndefined();
		});
	}
});

describe("McpAppFrame with sandboxUrl: the widget csp", () => {
	const DECLARED = {
		connectDomains: ["https://api.example.test"],
		resourceDomains: ["https://cdn.example.test"],
	};

	function paramsOf(posted: Posted[]): unknown {
		const sent = resourceReadies(posted);
		expect(sent).toHaveLength(1);
		return sent[0].data.params;
	}

	test("fetch first, then proxy-ready: csp goes with html and sandbox", async () => {
		const { posted, fromFrame } = await renderFrame({
			sandboxUrl: SANDBOX_URL,
		});
		await answerResource(
			0,
			Response.json({ uri: URI, html: HTML, csp: DECLARED }),
		);
		await fromFrame(proxyReady());
		const params = paramsOf(posted);
		expect(field(params, "html")).toBe(HTML);
		expect(tokens(String(field(params, "sandbox")))).toEqual([
			"allow-forms",
			"allow-scripts",
		]);
		expect(field(params, "csp")).toEqual(DECLARED);
		expect(resourceReadies(posted)[0].targetOrigin).toBe(SANDBOX_ORIGIN);
	});

	test("proxy-ready first, then fetch: csp goes with html and sandbox", async () => {
		const { posted, fromFrame } = await renderFrame({
			sandboxUrl: SANDBOX_URL,
		});
		await fromFrame(proxyReady());
		await answerResource(
			0,
			Response.json({ uri: URI, html: HTML, csp: DECLARED }),
		);
		const params = paramsOf(posted);
		expect(field(params, "html")).toBe(HTML);
		expect(field(params, "csp")).toEqual(DECLARED);
	});

	test("repeated proxy-ready announcements send the csp once", async () => {
		const { posted, fromFrame } = await renderFrame({
			sandboxUrl: SANDBOX_URL,
		});
		await fromFrame(proxyReady());
		await answerResource(
			0,
			Response.json({ uri: URI, html: HTML, csp: DECLARED }),
		);
		await fromFrame(proxyReady());
		await fromFrame(proxyReady());
		expect(field(paramsOf(posted), "csp")).toEqual(DECLARED);
	});

	for (const [label, body] of [
		["no csp", { uri: URI, html: HTML }],
		["csp null", { uri: URI, html: HTML, csp: null }],
		["a CSP string", { uri: URI, html: HTML, csp: "connect-src *" }],
	] satisfies Array<[string, Record<string, unknown>]>) {
		test(`an answer with ${label} posts html and sandbox without a csp key`, async () => {
			const { posted, fromFrame } = await renderFrame({
				sandboxUrl: SANDBOX_URL,
			});
			await answerResource(0, Response.json(body));
			await fromFrame(proxyReady());
			const params = paramsOf(posted);
			expect(field(params, "html")).toBe(HTML);
			expect(
				typeof params === "object" && params !== null && "csp" in params,
			).toBe(false);
		});
	}

	test("the posted csp keeps only the four lists and their string entries", async () => {
		const { posted, fromFrame } = await renderFrame({
			sandboxUrl: SANDBOX_URL,
		});
		await answerResource(
			0,
			Response.json({
				uri: URI,
				html: HTML,
				csp: {
					connectDomains: ["https://api.example.test", 7, null],
					scriptDomains: ["https://evil.example.test"],
				},
			}),
		);
		await fromFrame(proxyReady());
		expect(field(paramsOf(posted), "csp")).toEqual({
			connectDomains: ["https://api.example.test"],
		});
	});

	test("a csp without html sends nothing", async () => {
		const { posted, fromFrame } = await renderFrame({
			sandboxUrl: SANDBOX_URL,
		});
		await answerResource(0, Response.json({ uri: URI, csp: DECLARED }));
		await fromFrame(proxyReady());
		expect(resourceReadies(posted)).toHaveLength(0);
		expect(JSON.stringify(posted)).not.toContain("api.example.test");
	});

	test("a new resourceUri never gets the old widget's csp", async () => {
		await renderFrame({ sandboxUrl: SANDBOX_URL });
		const NEXT_URI = "ui://acme/next.html";
		await act(async () => {
			root.render(
				createElement(McpAppFrame, {
					...BASE_PROPS,
					sandboxUrl: SANDBOX_URL,
					resourceUri: NEXT_URI,
				}),
			);
		});
		const second = attachView(frame());
		await send(second.view, SANDBOX_ORIGIN, proxyReady());
		await answerResource(
			0,
			Response.json({ uri: URI, html: HTML, csp: DECLARED }),
		);
		await answerResource(
			1,
			Response.json({ uri: NEXT_URI, html: "<p>next</p>" }),
		);
		const params = paramsOf(second.posted);
		expect(field(params, "html")).toBe("<p>next</p>");
		expect(field(params, "csp")).toBeUndefined();
		expect(JSON.stringify(second.posted)).not.toContain("api.example.test");
	});
});

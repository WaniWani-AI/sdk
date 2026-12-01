import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { Window } from "happy-dom";

const win = new Window({
	url: "https://shop.example.com/pricing",
	settings: {
		disableIframePageLoading: true,
		disableJavaScriptFileLoading: true,
		disableCSSFileLoading: true,
	},
});
const DOM_GLOBALS = [
	"document",
	"navigator",
	"localStorage",
	"sessionStorage",
	"location",
	"HTMLElement",
	"HTMLDivElement",
	"HTMLIFrameElement",
	"HTMLButtonElement",
	"HTMLAnchorElement",
	"HTMLTextAreaElement",
	"HTMLInputElement",
	"HTMLScriptElement",
	"Element",
	"Node",
	"Text",
	"Comment",
	"DocumentFragment",
	"ShadowRoot",
	"Event",
	"CustomEvent",
	"KeyboardEvent",
	"MouseEvent",
	"MutationObserver",
	"IntersectionObserver",
	"ResizeObserver",
	"customElements",
	"requestAnimationFrame",
	"cancelAnimationFrame",
	"getComputedStyle",
] as const;
for (const key of DOM_GLOBALS) {
	Object.assign(globalThis, { [key]: Reflect.get(win, key) });
}
Object.assign(globalThis, {
	window: win,
	IS_REACT_ACT_ENVIRONMENT: true,
	indexedDB: new IDBFactory(),
	IDBKeyRange,
});
Object.assign(win, { SyntaxError });

const REAL_FETCH = globalThis.fetch;
const OWN_API = "https://api.example.test/api/mcp/chat";
const DECOY_API = "https://decoy.example.test/api/mcp/chat";

const addScript = (
	where: "head" | "body",
	attributes: Record<string, string>,
): HTMLScriptElement => {
	const script = document.createElement("script");
	for (const [name, value] of Object.entries(attributes)) {
		script.setAttribute(name, value);
	}
	document[where].appendChild(script);
	return script;
};

addScript("head", { src: "https://cdn.vendor.example/embed.js" });
addScript("head", {
	src: "https://analytics.vendor.example/a.js",
	"data-token": "someone-else",
	"data-api": DECOY_API,
});
const own = addScript("body", {
	src: "https://cdn.jsdelivr.net/npm/@waniwani/chat@1/dist/embed.js",
	"data-api": OWN_API,
	"data-mode": "floating",
});

let currentScript: HTMLScriptElement | null = own;
Object.defineProperty(document, "currentScript", {
	configurable: true,
	get: () => currentScript,
});

const { act } = await import("react");
// Fresh module instance, evaluated while `currentScript` is the bundle's own tag.
await import(`../embed?own-script=${Date.now()}`);
currentScript = null;

const fetched: string[] = [];
globalThis.fetch = Object.assign(
	async (input: string | URL | Request) => {
		fetched.push(input instanceof Request ? input.url : String(input));
		return Response.json({});
	},
	{ preconnect: REAL_FETCH.preconnect },
);
const consoleSpies = [
	spyOn(console, "info").mockImplementation(() => {}),
	spyOn(console, "warn").mockImplementation(() => {}),
];

afterAll(() => {
	act(() => {
		window.WaniWani?.chat?.destroy();
	});
	globalThis.fetch = REAL_FETCH;
	for (const spy of consoleSpies) {
		spy.mockRestore();
	}
});

describe("init() after the bundle evaluated, as in an onload handler", () => {
	test("reads the tag captured at evaluation, not a decoy script on the page", async () => {
		await act(async () => {
			window.WaniWani?.chat?.init({ token: "wwp_own" });
			await new Promise((resolve) => setTimeout(resolve, 20));
		});

		expect(fetched.some((url) => url.startsWith(`${OWN_API}/config`))).toBe(
			true,
		);
		expect(fetched.some((url) => url.startsWith(DECOY_API))).toBe(false);
		expect(document.getElementById("waniwani-chat-embed")).not.toBeNull();
		expect(document.querySelector("[data-waniwani-embed]")).toBeNull();
	});
});

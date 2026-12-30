// The script tag and the React components under each consent state, against a
// stubbed API: what reaches storage and what goes out on the network.

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { __resetConsent } from "@waniwani/core/shared/consent";
import { __resetPageVisitorId } from "@waniwani/core/shared/visitor-id";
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
	"screen",
	"location",
	"HTMLElement",
	"HTMLDivElement",
	"HTMLIFrameElement",
	"HTMLFormElement",
	"HTMLButtonElement",
	"HTMLAnchorElement",
	"HTMLTextAreaElement",
	"HTMLInputElement",
	"HTMLScriptElement",
	"HTMLLinkElement",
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
	"PointerEvent",
	"MutationObserver",
	"IntersectionObserver",
	"ResizeObserver",
	"customElements",
	"matchMedia",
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
	IDBKeyRange,
});
Object.assign(win, { SyntaxError });

const { act, createElement, StrictMode } = await import("react");
const { createRoot } = await import("react-dom/client");
const { WaniwaniChat } = await import("../../layouts/waniwani-chat");
const { getConsent, setConsent } = await import("../../index");
const { __resetPageViewGuard } = await import("../../lib/page-view");

const API = "https://app.waniwani.ai/api/mcp/chat";
const ID_KEY = "waniwani-visitor-id";
const REAL_FETCH = globalThis.fetch;

type Sent = {
	name: string;
	correlation: { visitorId?: string };
	properties: Record<string, unknown>;
};
let events: Sent[] = [];
let urls: string[] = [];
const names = () => events.map((event) => event.name).sort();
const chat = () => {
	const api = window.WaniWani?.chat;
	if (!api) {
		throw new Error("embed not loaded");
	}
	return api;
};
const storedId = () => JSON.parse(localStorage.getItem(ID_KEY) ?? "null")?.id;
const waniwaniKeys = () =>
	[localStorage, sessionStorage].flatMap((storage) =>
		Array.from({ length: storage.length }, (_, i) => storage.key(i)),
	);
const settle = () =>
	act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 60));
	});

let currentScript: HTMLScriptElement | null = null;
Object.defineProperty(document, "currentScript", {
	configurable: true,
	get: () => currentScript,
});
let readyState = "complete";
Object.defineProperty(document, "readyState", {
	configurable: true,
	get: () => readyState,
});

/** Evaluates the bundle the way the browser does for this script tag. */
async function loadScript(attributes: Record<string, string> = {}) {
	const script = document.createElement("script");
	for (const [name, value] of Object.entries({
		src: "https://cdn.example/embed.js",
		"data-token": "wwp_test",
		"data-mode": "inline",
		...attributes,
	})) {
		script.setAttribute(name, value);
	}
	document.body.appendChild(script);
	currentScript = script;
	await act(async () => {
		await import(`../embed?consent=${Math.random()}`);
	});
	currentScript = null;
	await settle();
}

const roots: ReturnType<typeof createRoot>[] = [];
const consoleSpies: Array<{ mockRestore: () => void }> = [];

beforeEach(() => {
	Object.assign(globalThis, { indexedDB: new IDBFactory() });
	localStorage.clear();
	sessionStorage.clear();
	__resetPageViewGuard();
	events = [];
	urls = [];
	readyState = "complete";
	consoleSpies.push(
		spyOn(console, "info").mockImplementation(() => {}),
		spyOn(console, "warn").mockImplementation(() => {}),
	);
	globalThis.fetch = Object.assign(
		async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input instanceof Request ? input.url : input);
			urls.push(url);
			if (url.endsWith("/events/v2/batch")) {
				events.push(...JSON.parse(String(init?.body)).events);
			}
			if (url.includes("/config")) {
				return Response.json({
					source: "acme-web",
					channelId: "chan_1",
					enableThreadHistory: true,
					suggestions: ["Plans", "Pricing"],
				});
			}
			return Response.json({});
		},
		{ preconnect: REAL_FETCH.preconnect },
	);
});

afterEach(async () => {
	await act(async () => {
		window.WaniWani?.chat?.destroy();
		for (const root of roots.splice(0)) {
			root.unmount();
		}
	});
	document.body.innerHTML = "";
	__resetPageVisitorId();
	__resetConsent();
	localStorage.clear();
	sessionStorage.clear();
	for (const spy of consoleSpies.splice(0)) {
		spy.mockRestore();
	}
	globalThis.fetch = REAL_FETCH;
});

describe("the script tag", () => {
	test("with no consent set, stores and sends as before", async () => {
		await loadScript();

		expect(chat().getConsent()).toBe("granted");
		expect(waniwaniKeys().sort()).toEqual(["waniwani-config", ID_KEY]);
		expect(names()).toEqual(["page.viewed", "suggestion.shown"]);
		expect(events[0].correlation.visitorId).toBe(storedId());
	});

	for (const [value, state] of [
		["pending", "pending"],
		["denied", "denied"],
		["nope", "pending"],
		["", "pending"],
	] as const) {
		test(`data-consent="${value}" is ${state}: stores nothing and sends no event on load`, async () => {
			const open = spyOn(indexedDB, "open");
			await loadScript({ "data-consent": value });

			expect(chat().getConsent()).toBe(state);
			expect(waniwaniKeys()).toEqual([]);
			expect(open).not.toHaveBeenCalled();
			expect(events).toEqual([]);
			expect(chat().getVisitorId()).toBe(chat().getVisitorId());
		});
	}

	test("the held page view goes out once on grant, with the stored id and the current URL", async () => {
		await loadScript({ "data-consent": "pending" });
		const id = chat().getVisitorId();
		win.history.pushState({}, "", "/checkout");

		await act(async () => {
			expect(chat().setConsent("granted")).toBe("granted");
		});
		await settle();
		await act(async () => {
			chat().setConsent("pending");
			chat().setConsent("granted");
		});
		await settle();
		win.history.pushState({}, "", "/pricing");

		expect(names()).toEqual(["page.viewed"]);
		expect(storedId()).toBe(id);
		expect(events[0].correlation.visitorId).toBe(id);
		expect(events[0].properties.url).toBe("https://shop.example.com/checkout");
	});

	test("denied drops the held page view", async () => {
		await loadScript({ "data-consent": "pending" });
		await act(async () => {
			chat().setConsent("denied");
			chat().setConsent("granted");
		});
		await settle();

		expect(events).toEqual([]);
	});

	test("consent given after the chat is destroyed sends no page view", async () => {
		await loadScript({ "data-consent": "pending" });
		await act(async () => {
			chat().destroy();
			chat().setConsent("granted");
		});
		await settle();

		expect(events).toEqual([]);
	});

	test("withdrawal deletes what is stored and later events carry a new id", async () => {
		await loadScript();
		const id = storedId();
		await act(async () => {
			chat().setConsent("denied");
		});
		await settle();
		expect(waniwaniKeys()).toEqual([]);

		events = [];
		await act(async () => {
			await chat().identify("user-1");
			chat().destroy();
		});
		await settle();
		expect(names()).toEqual(["user.identified"]);
		expect(events[0].correlation.visitorId).toBeTruthy();
		expect(events[0].correlation.visitorId).not.toBe(id);
		// Attribution comes from the page's own copy of the config.
		expect(events[0].properties.channelId).toBe("chan_1");
	});

	test("data-consent already applies to calls made before init()", async () => {
		readyState = "loading";
		await loadScript({ "data-consent": "pending" });
		chat().getVisitorId();

		expect(urls).toEqual([]);
		expect(waniwaniKeys()).toEqual([]);
	});

	test("init({ consent }) replaces data-consent", async () => {
		await loadScript({ "data-token": "", "data-consent": "granted" });
		await act(async () => {
			chat().init({ token: "wwp_test", api: API, consent: "pending" });
		});
		await settle();

		expect(chat().getConsent()).toBe("pending");
		expect(waniwaniKeys()).toEqual([]);
	});

	test("setConsent before init() replaces data-consent and init({ consent })", async () => {
		await loadScript({ "data-token": "", "data-consent": "granted" });
		await act(async () => {
			chat().setConsent("denied");
			chat().init({ token: "wwp_test", api: API, consent: "granted" });
		});
		await settle();

		expect(chat().getConsent()).toBe("denied");
		expect(events).toEqual([]);
		expect(waniwaniKeys()).toEqual([]);
	});
});

describe("the consent prop", () => {
	type Props = Parameters<typeof WaniwaniChat>[0];
	const element = (consent: Props["consent"], title = "Support") =>
		createElement(
			StrictMode,
			null,
			createElement(WaniwaniChat, {
				token: "wwp_test",
				consent,
				overrides: { title, suggestions: ["Plans"] },
			}),
		);
	async function mount(consent: Props["consent"]) {
		const node = document.createElement("div");
		document.body.appendChild(node);
		const root = createRoot(node);
		roots.push(root);
		await act(async () => root.render(element(consent)));
		await settle();
		return root;
	}

	test("pending applies before the first storage read, and grant sends one page view", async () => {
		// Hold the real stores, so only the chat's own reads are counted.
		const stores = { localStorage, sessionStorage };
		const touched: string[] = [];
		for (const [name, store] of Object.entries(stores)) {
			const counted = new Proxy(store, {
				get(target, key) {
					touched.push(`${name}.${String(key)}`);
					const value = Reflect.get(target, key);
					return typeof value === "function" ? value.bind(target) : value;
				},
			});
			Object.assign(globalThis, { [name]: counted });
			Object.defineProperty(win, name, { configurable: true, value: counted });
		}
		const root = await mount("pending");
		expect(touched).toEqual([]);
		for (const [name, value] of Object.entries(stores)) {
			Object.assign(globalThis, { [name]: value });
			Object.defineProperty(win, name, { configurable: true, value });
		}
		expect(waniwaniKeys()).toEqual([]);
		expect(events).toEqual([]);

		await act(async () => root.render(element("granted")));
		await settle();
		expect(names()).toEqual(["page.viewed"]);
		expect(storedId()).toBe(events[0].correlation.visitorId);
	});

	test("a re-render with the same value does not undo setConsent", async () => {
		const root = await mount("pending");
		await act(async () => {
			setConsent("denied");
		});
		await act(async () => root.render(element("pending", "Help")));
		expect(getConsent()).toBe("denied");

		await act(async () => root.render(element("granted", "Help")));
		expect(getConsent()).toBe("granted");
	});

	test("without the prop, the state is left alone", async () => {
		setConsent("pending");
		await mount(undefined);
		expect(getConsent()).toBe("pending");
	});
});

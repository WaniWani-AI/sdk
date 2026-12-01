import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { findScriptTag, parseConfigFromScript, resolveConfig } from "../config";

const GLOBAL_KEYS = ["document", "HTMLScriptElement"] as const;
const originals = new Map(
	GLOBAL_KEYS.map((key) => [key, Reflect.get(globalThis, key)]),
);

let win: Window;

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

const setCurrentScript = (el: HTMLScriptElement | null) => {
	Object.defineProperty(win.document, "currentScript", {
		configurable: true,
		get: () => el,
	});
};

beforeEach(() => {
	win = new Window({
		url: "https://host.example/",
		settings: {
			disableIframePageLoading: true,
			disableJavaScriptFileLoading: true,
			disableCSSFileLoading: true,
		},
	});
	for (const key of GLOBAL_KEYS) {
		Object.assign(globalThis, { [key]: Reflect.get(win, key) });
	}
	setCurrentScript(null);
});

afterAll(() => {
	for (const [key, value] of originals) {
		Object.assign(globalThis, { [key]: value });
	}
});

describe("init() from onload, with the bundle's own tag captured", () => {
	test("a third-party script whose src contains embed, earlier in the page, does not take the config", () => {
		addScript("head", { src: "https://cdn.vendor.example/embed.js" });
		const own = addScript("body", {
			src: "https://cdn.jsdelivr.net/npm/@waniwani/chat@1/dist/embed.js",
			"data-mode": "floating",
			"data-hide-powered-by": "true",
			"data-placeholder": "Ask us",
		});

		const el = findScriptTag(own);
		const config = parseConfigFromScript(el);

		expect(el).toBe(own);
		expect(config.mode).toBe("floating");
		expect(config.hidePoweredBy).toBe(true);
		expect(config.placeholder).toBe("Ask us");
	});

	test("a script that carries data-token elsewhere in the page loses to the captured tag", () => {
		addScript("head", {
			src: "https://analytics.vendor.example/a.js",
			"data-token": "someone-else",
		});
		const own = addScript("body", {
			src: "https://app.waniwani.ai/embed.js",
			"data-mode": "floating",
		});

		const config = parseConfigFromScript(findScriptTag(own));

		expect(config.token).toBeUndefined();
		expect(config.mode).toBe("floating");
	});

	test("the captured tag wins over the live currentScript of a host inline script", () => {
		const own = addScript("head", {
			src: "https://app.waniwani.ai/embed.js",
			"data-mode": "floating",
		});
		setCurrentScript(addScript("body", {}));

		expect(findScriptTag(own)).toBe(own);
	});
});

describe("no captured tag", () => {
	test("a script whose src contains embed and no data-token is never picked", () => {
		addScript("head", { src: "https://cdn.vendor.example/embed.js" });

		expect(findScriptTag(null)).toBeNull();
		expect(parseConfigFromScript(null)).toEqual({});
	});

	test("the live currentScript wins over a script that carries data-token", () => {
		const live = addScript("head", {
			src: "https://app.waniwani.ai/embed.js",
			"data-mode": "composer",
		});
		addScript("body", {
			src: "https://analytics.vendor.example/a.js",
			"data-token": "someone-else",
		});
		setCurrentScript(live);

		expect(findScriptTag(null)).toBe(live);
	});

	test("a script that carries data-token is used when nothing else is known", () => {
		const tagged = addScript("body", {
			src: "https://app.waniwani.ai/embed.js",
			"data-token": "wwp_public",
		});

		expect(findScriptTag(null)).toBe(tagged);
	});
});

describe("resolveConfig without a script snapshot (React components)", () => {
	test("ignores the data-* attributes of every <script> on the host page", () => {
		const tag = addScript("head", {
			src: "https://app.waniwani.ai/embed.js",
			"data-token": "page-token",
			"data-mode": "floating",
			"data-hide-powered-by": "true",
		});
		setCurrentScript(tag);

		const config = resolveConfig({ token: "react-token" });

		expect(config.token).toBe("react-token");
		expect(config.mode).toBeUndefined();
		expect(config.hidePoweredBy).toBeUndefined();
	});
});

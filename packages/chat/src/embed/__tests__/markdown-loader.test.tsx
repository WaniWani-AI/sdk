import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";

const win = new Window({
	url: "https://shop.example.com",
	settings: { disableJavaScriptFileLoading: true },
});
for (const key of [
	"document",
	"navigator",
	"HTMLElement",
	"HTMLScriptElement",
	"Element",
	"Node",
	"Event",
	"EventTarget",
	"getComputedStyle",
] as const) {
	// biome-ignore lint/suspicious/noExplicitAny: test setup
	(globalThis as any)[key] = (win as any)[key];
}
// biome-ignore lint/suspicious/noExplicitAny: test setup
(globalThis as any).window = win;
// biome-ignore lint/suspicious/noExplicitAny: test setup
(win as any).SyntaxError = SyntaxError;
// biome-ignore lint/suspicious/noExplicitAny: test setup
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { MARKDOWN_BRIDGE_KEY, readMarkdownBridge } = await import(
	"../markdown-bridge"
);
const { loadMarkdownRenderer, resetMarkdownLoaderForTest, setMarkdownSource } =
	await import("../markdown-loader");
const { Streamdown } = await import("../shims/streamdown-lazy");

const BUNDLE =
	"https://cdn.jsdelivr.net/npm/@waniwani/chat@9.9.9/dist/embed.js";

function ownScript(src: string): HTMLScriptElement {
	const script = document.createElement("script");
	script.src = src;
	return script;
}

// Tags the loader adds, kept out of the document so nothing loads or fails
// on its own: a test fires `load` or `error` itself.
let added: HTMLScriptElement[] = [];
const appendChild = spyOn(document.head, "appendChild");

function addedScripts(): HTMLScriptElement[] {
	return added;
}

function FakeRenderer({ children }: { children?: unknown }) {
	return createElement("strong", { "data-fake": "" }, String(children));
}

let container: HTMLElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
	resetMarkdownLoaderForTest();
	added = [];
	appendChild.mockImplementation(<T extends Node>(node: T): T => {
		added.push(node as unknown as HTMLScriptElement);
		return node;
	});
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
});

describe("embed-markdown.js loader", () => {
	test("loads the file from the folder embed.js came from", () => {
		setMarkdownSource(ownScript(BUNDLE));
		loadMarkdownRenderer();
		loadMarkdownRenderer();

		const scripts = addedScripts();
		expect(scripts).toHaveLength(1);
		expect(scripts[0]?.src).toBe(
			"https://cdn.jsdelivr.net/npm/@waniwani/chat@9.9.9/dist/embed-markdown.js",
		);
		expect(Reflect.get(globalThis, MARKDOWN_BRIDGE_KEY)).toBeDefined();
	});

	test("loads nothing when embed.js has no script tag of its own", () => {
		setMarkdownSource(null);
		loadMarkdownRenderer();
		expect(addedScripts()).toHaveLength(0);
	});

	test("stops after three failed loads", () => {
		setMarkdownSource(ownScript(BUNDLE));
		for (let i = 0; i < 5; i++) {
			loadMarkdownRenderer();
			added.at(-1)?.dispatchEvent(new Event("error"));
		}
		expect(addedScripts()).toHaveLength(3);
	});

	test("plain text mounts without loading the file", () => {
		setMarkdownSource(ownScript(BUNDLE));
		act(() => {
			root.render(
				createElement(Streamdown, {}, "Hi, I can help you compare plans."),
			);
		});

		expect(
			container.querySelector("[data-markdown='pending']")?.textContent,
		).toBe("Hi, I can help you compare plans.");
		expect(addedScripts()).toHaveLength(0);
	});

	test("shows plain text, then the renderer once the file registers it", () => {
		setMarkdownSource(ownScript(BUNDLE));
		act(() => {
			root.render(
				createElement(Streamdown, { className: "reply" }, "**Gold**\nplans"),
			);
		});

		const pending = container.querySelector("[data-markdown='pending']");
		expect(pending?.textContent).toBe("**Gold**\nplans");
		expect(pending?.className).toContain("reply");
		// Mounting started the load.
		expect(addedScripts()).toHaveLength(1);

		act(() => {
			readMarkdownBridge().register({
				Streamdown: FakeRenderer as unknown as typeof Streamdown,
			});
		});

		expect(container.querySelector("[data-markdown='pending']")).toBeNull();
		expect(container.querySelector("[data-fake]")?.textContent).toBe(
			"**Gold**\nplans",
		);
	});
});

import { afterEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";

const win = new Window({ url: "https://host.example" });
Object.assign(globalThis, {
	window: win,
	document: win.document,
	navigator: win.navigator,
	HTMLElement: win.HTMLElement,
	Element: win.Element,
	Node: win.Node,
	Text: win.Text,
	Comment: win.Comment,
	DocumentFragment: win.DocumentFragment,
	Event: win.Event,
	MutationObserver: win.MutationObserver,
	IS_REACT_ACT_ENVIRONMENT: true,
});

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { PoweredBy } = await import("./powered-by");

let container: HTMLElement;
let root: ReturnType<typeof createRoot>;

afterEach(() => {
	act(() => root?.unmount());
	container?.remove();
});

function logoSrc(api: string | undefined): string | null {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	act(() => {
		root.render(createElement(PoweredBy, { api }));
	});
	return (
		container.querySelector("[data-waniwani-logo]")?.getAttribute("src") ?? null
	);
}

describe("PoweredBy loads the logo from the origin of the chat API", () => {
	test("an EU API loads the logo from the EU host", () => {
		expect(logoSrc("https://eu.app.waniwani.ai/api/mcp/chat")).toBe(
			"https://eu.app.waniwani.ai/assets/waniwani-logo.svg",
		);
	});

	test("a US API loads the logo from the US host", () => {
		expect(logoSrc("https://app.waniwani.ai/api/mcp/chat")).toBe(
			"https://app.waniwani.ai/assets/waniwani-logo.svg",
		);
	});

	test("the query of the API does not go into the logo URL", () => {
		expect(logoSrc("https://eu.app.waniwani.ai/api/mcp/chat?test=1")).toBe(
			"https://eu.app.waniwani.ai/assets/waniwani-logo.svg",
		);
	});

	test("a root-relative platform API loads the logo from the page origin", () => {
		expect(logoSrc("/api/mcp/chat")).toBe("/assets/waniwani-logo.svg");
	});

	test("an API off the platform mount loads the logo from the default API host", () => {
		expect(logoSrc("/api/waniwani")).toBe(
			"https://app.waniwani.ai/assets/waniwani-logo.svg",
		);
		expect(logoSrc("https://chat.host.example/api/chat")).toBe(
			"https://app.waniwani.ai/assets/waniwani-logo.svg",
		);
	});

	test("no API loads the logo from the default API host", () => {
		expect(logoSrc(undefined)).toBe(
			"https://app.waniwani.ai/assets/waniwani-logo.svg",
		);
	});
});

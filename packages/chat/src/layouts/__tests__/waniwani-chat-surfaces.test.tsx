import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";

const win = new Window({ url: "https://shop.example.com/pricing" });
for (const key of [
	"document",
	"navigator",
	"localStorage",
	"sessionStorage",
	"screen",
	"location",
	"HTMLElement",
	"HTMLDivElement",
	"HTMLFormElement",
	"HTMLInputElement",
	"HTMLTextAreaElement",
	"HTMLScriptElement",
	"Element",
	"Node",
	"Text",
	"Comment",
	"DocumentFragment",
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

// Other suites in this process mock `useChat` module-wide, so this one does
// too, on purpose: what is under test is which surface mounts and what it
// hands the chat, not the AI SDK transport.
const sentTexts: string[] = [];
// @ts-expect-error -- bun:test `mock.module` exists at runtime but has no TS type
mock.module("@ai-sdk/react", () => ({
	useChat() {
		return {
			messages: [],
			sendMessage: (message: { text?: string }) => {
				sentTexts.push(message.text ?? "");
			},
			setMessages: () => {},
			status: "ready",
			stop: async () => {},
			addToolOutput: () => {},
		};
	},
}));
// @ts-expect-error -- bun:test `mock.module` exists at runtime but has no TS type
mock.module("../../lib/lenient-chat-transport", () => ({
	LenientChatTransport: class {},
}));

const { act, createElement, createRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { WaniwaniChat, overridesToConfig } = await import("../waniwani-chat");
const { parseConfigFromScript, resolveConfig } = await import(
	"../../embed/config"
);
const { getOrCreateVisitorId } = await import("../../lib/visitor-context");
type ChatHandle = import("../../@types").ChatHandle;
type ChatProps = import("../waniwani-chat").WaniwaniChatProps;
type Overrides = import("../waniwani-chat").WaniwaniChatOverrides;
type WidgetEvent = import("../../embed/widget-events").WidgetEvent;

const API = "https://brand.mock/api/chat";

const realFetch = globalThis.fetch;
const realRequestAnimationFrame = globalThis.requestAnimationFrame;
let container: HTMLElement;
let root: ReturnType<typeof createRoot> | null = null;

beforeEach(() => {
	// BorderGlow's one-off sweep drives React state from an uncancellable rAF
	// loop for 2 s; the tests do not exercise it.
	globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
	sentTexts.length = 0;
	globalThis.fetch = (async () =>
		new Response("{}", {
			status: 200,
			headers: { "Content-Type": "application/json" },
		})) as unknown as typeof fetch;
	win.sessionStorage.clear();
	win.localStorage.clear();
	container = document.createElement("div");
	document.body.appendChild(container);
});

afterEach(() => {
	if (root) {
		act(() => root?.unmount());
		root = null;
	}
	container.remove();
	globalThis.fetch = realFetch;
	globalThis.requestAnimationFrame = realRequestAnimationFrame;
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function settle(ms = 30) {
	await act(async () => {
		await wait(ms);
	});
}

async function render(props: Partial<ChatProps> & { overrides?: Overrides }) {
	root = createRoot(container);
	await act(async () => {
		root?.render(
			createElement(WaniwaniChat, {
				token: "wwp_test",
				channelId: "chan_1",
				...props,
				overrides: {
					api: API,
					locale: "en",
					disablePageView: true,
					...props.overrides,
				},
			}),
		);
	});
	await settle();
}

function overlays(): HTMLElement[] {
	return Array.from(
		document.body.querySelectorAll<HTMLElement>("[data-waniwani-overlay]"),
	);
}

function panel(): HTMLElement | null {
	return document.body.querySelector<HTMLElement>(
		'[data-waniwani-overlay] [data-waniwani-floating="panel"]',
	);
}

function composerTextarea(): HTMLTextAreaElement {
	const el = container.querySelector<HTMLTextAreaElement>(
		'[data-waniwani-composer="input"] textarea',
	);
	if (!el) {
		throw new Error("no composer textarea");
	}
	return el;
}

function typeInto(input: HTMLTextAreaElement, value: string) {
	const setter = Object.getOwnPropertyDescriptor(
		Object.getPrototypeOf(input),
		"value",
	)?.set;
	setter?.call(input, value);
	input.dispatchEvent(new win.Event("input", { bubbles: true }) as never);
}

// The same surface a customer configured on the script tag:
//   data-mode="composer" data-panel-layout="sidebar" data-theme="light"
//   data-composer-variant="outline" data-send-icon="right"
// plus brand colors and font through `appearance.variables`, and their
// analytics device id as the visitor id.
const CUSTOMER_OVERRIDES: Overrides = {
	mode: "composer",
	panelLayout: "sidebar",
	composer: { variant: "outline" },
	sendIcon: "right",
	appearance: {
		theme: "light",
		variables: {
			primaryColor: "#2a2e60",
			fontFamily: '"DM Sans", sans-serif',
		},
	},
};

describe("WaniwaniChat mode", () => {
	test("defaults to inline: the full chat in place and no overlay", async () => {
		await render({});
		expect(container.querySelector(".ww-root")).not.toBeNull();
		expect(container.querySelector("[data-waniwani-composer]")).toBeNull();
		expect(overlays()).toHaveLength(0);
	});

	test("composer renders only the input in place and the panel in a body-level overlay", async () => {
		await render({ overrides: { mode: "composer" } });
		const composer = container.querySelector(
			'[data-waniwani-composer="input"]',
		);
		expect(composer).not.toBeNull();
		// The chat itself is not in the host's tree.
		expect(
			container.querySelector('[data-waniwani-floating="panel"]'),
		).toBeNull();
		expect(overlays()).toHaveLength(1);
		const p = panel();
		expect(p).not.toBeNull();
		expect(p?.getAttribute("data-state")).toBe("hidden");
		expect(p?.querySelector(".ww-root")?.getAttribute("data-mode")).toBe(
			"composer",
		);
	});

	test("floating renders nothing in place and the dock in the overlay", async () => {
		await render({ overrides: { mode: "floating", appearDelay: 0 } });
		expect(container.childElementCount).toBe(0);
		const [overlay] = overlays();
		expect(
			overlay?.querySelector('[data-waniwani-floating="dock"]'),
		).not.toBeNull();
		expect(
			overlay
				?.querySelector('[data-waniwani-floating="panel"] .ww-root')
				?.getAttribute("data-mode"),
		).toBe("floating");
	});

	test("unmount removes the overlay", async () => {
		await render({ overrides: { mode: "composer" } });
		expect(overlays()).toHaveLength(1);
		act(() => root?.unmount());
		root = null;
		expect(overlays()).toHaveLength(0);
	});

	test("switching mode remounts the right surface", async () => {
		await render({ overrides: { mode: "composer" } });
		await act(async () => {
			root?.render(
				createElement(WaniwaniChat, {
					token: "wwp_test",
					channelId: "chan_1",
					overrides: { api: API, locale: "en", disablePageView: true },
				}),
			);
		});
		await settle();
		expect(container.querySelector("[data-waniwani-composer]")).toBeNull();
		expect(container.querySelector(".ww-root")).not.toBeNull();
		expect(overlays()).toHaveLength(0);
	});

	test("className lands on the in-flow composer wrapper", async () => {
		await render({
			className: "hero-composer",
			overrides: { mode: "composer" },
		});
		const wrapper = container.querySelector(".hero-composer");
		expect(
			wrapper?.querySelector('[data-waniwani-composer="input"]'),
		).not.toBeNull();
	});
});

describe("WaniwaniChat composer + sidebar (customer config)", () => {
	test("the script's data-* attributes and the React overrides resolve to the same surface", () => {
		const script = document.createElement("script");
		for (const [name, value] of [
			["data-token", "wwp_test"],
			["data-mode", "composer"],
			["data-panel-layout", "sidebar"],
			["data-theme", "light"],
			["data-composer-variant", "outline"],
			["data-send-icon", "right"],
		]) {
			script.setAttribute(name, value);
		}
		const fromScript = resolveConfig(
			undefined,
			undefined,
			parseConfigFromScript(script as unknown as HTMLScriptElement),
		);
		const fromReact = resolveConfig(
			{ ...overridesToConfig(CUSTOMER_OVERRIDES), token: "wwp_test" },
			undefined,
			undefined,
		);
		expect(fromReact.mode).toBe(fromScript.mode);
		expect(fromReact.panelLayout).toBe(fromScript.panelLayout);
		expect(fromReact.composer?.variant).toBe(fromScript.composer?.variant);
		expect(fromReact.sendIcon).toBe(fromScript.sendIcon);
		expect(fromReact.appearance?.theme).toBe(fromScript.appearance?.theme);
	});

	test("renders the outline composer and a sidebar panel with the brand theme", async () => {
		await render({ overrides: CUSTOMER_OVERRIDES });

		const composer = container.querySelector<HTMLElement>(
			'[data-waniwani-composer="input"]',
		);
		expect(composer?.getAttribute("data-composer-variant")).toBe("outline");
		// The outline box reads the host's `--ww-composer-*` custom properties,
		// as in the script embed. (happy-dom drops the nested `var()` values of
		// the radius and send color, so the shadow is the one left to check.)
		expect(
			composer?.querySelector('[style*="--ww-composer-shadow"]'),
		).not.toBeNull();
		// `appearance.variables` reach the composer and the portaled panel.
		expect(composer?.style.getPropertyValue("--ww-color-primary")).toBe(
			"#2a2e60",
		);
		expect(composer?.style.getPropertyValue("--ww-font")).toBe(
			'"DM Sans", sans-serif',
		);

		const p = panel();
		expect(p?.getAttribute("data-layout")).toBe("sidebar");
		expect(p?.className).toContain("ww:sm:w-[var(--ww-sidebar-width)]");
		const themed = p?.closest<HTMLElement>("[data-waniwani-chat]");
		expect(themed?.style.getPropertyValue("--ww-color-primary")).toBe(
			"#2a2e60",
		);
		expect(themed?.classList.contains("dark")).toBe(false);
		// The panel's own send button uses the right arrow.
		expect(p?.querySelector('[data-icon="right"]')).not.toBeNull();
	});

	test("sending from the composer opens the sidebar and hands the chat the message, with the visitor id applied", async () => {
		const events: WidgetEvent[] = [];
		await render({
			overrides: CUSTOMER_OVERRIDES,
			visitorId: () => "amp-device-123",
			onEvent: (event) => events.push(event),
		});
		// The chat reads the visitor id live on every request.
		expect(getOrCreateVisitorId()).toBe("amp-device-123");
		expect(panel()?.getAttribute("data-state")).toBe("hidden");

		const input = composerTextarea();
		await act(async () => {
			typeInto(input, "Which plans cover my family?");
		});
		await act(async () => {
			input.dispatchEvent(
				new win.KeyboardEvent("keydown", {
					key: "Enter",
					bubbles: true,
				}) as never,
			);
		});
		await settle(60);

		expect(panel()?.getAttribute("data-state")).not.toBe("hidden");
		expect(panel()?.getAttribute("data-layout")).toBe("sidebar");
		expect(sentTexts).toEqual(["Which plans cover my family?"]);
		const names = events.map((e) => e.name);
		expect(names).toContain("chat.ready");
		expect(names).toContain("chat.opened");
		expect(names).toContain("message.sent");
		expect(new Set(events.map((e) => e.mode))).toEqual(new Set(["composer"]));
	});

	test("a string visitorId is applied too", async () => {
		await render({ overrides: { mode: "composer" }, visitorId: "seg-42" });
		expect(getOrCreateVisitorId()).toBe("seg-42");
	});

	test("the ref's sendMessage opens the panel, as the script's sendMessage does", async () => {
		const ref = createRef<ChatHandle>();
		root = createRoot(container);
		await act(async () => {
			root?.render(
				createElement(WaniwaniChat, {
					ref,
					token: "wwp_test",
					channelId: "chan_1",
					overrides: {
						api: API,
						locale: "en",
						disablePageView: true,
						...CUSTOMER_OVERRIDES,
					},
				}),
			);
		});
		await settle();
		expect(typeof ref.current?.track).toBe("function");
		expect(typeof ref.current?.identify).toBe("function");
		expect(ref.current?.messages).toEqual([]);

		await act(async () => {
			ref.current?.sendMessage("Compare plans");
		});
		await settle(60);
		expect(panel()?.getAttribute("data-state")).not.toBe("hidden");
		expect(sentTexts).toEqual(["Compare plans"]);
	});

	test("overrides changed after mount reach the open surface", async () => {
		await render({ overrides: CUSTOMER_OVERRIDES });
		expect(panel()?.querySelector('[data-icon="right"]')).not.toBeNull();
		await act(async () => {
			root?.render(
				createElement(WaniwaniChat, {
					token: "wwp_test",
					channelId: "chan_1",
					overrides: {
						api: API,
						locale: "en",
						disablePageView: true,
						...CUSTOMER_OVERRIDES,
						sendIcon: "up",
					},
				}),
			);
		});
		await settle();
		expect(panel()?.querySelector('[data-icon="right"]')).toBeNull();
		expect(panel()?.querySelector('[data-icon="up"]')).not.toBeNull();
	});
});

describe("WaniwaniChat inline look props", () => {
	test("sendIcon reaches the inline chat", async () => {
		await render({ overrides: { sendIcon: "right" } });
		expect(container.querySelector('[data-icon="right"]')).not.toBeNull();
	});
});

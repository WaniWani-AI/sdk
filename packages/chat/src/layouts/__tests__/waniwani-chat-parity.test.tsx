// `WaniwaniChat` is `embed.js` as a React component. These tests fail when
// the two drift apart: an option the script reads that React can't take, a
// surface React renders differently, or a CSS rule the script puts in its
// shadow root that React's wrapper doesn't get.

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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
	"HTMLLinkElement",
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

// Other suites in this process mock `useChat` module-wide; this one does too,
// so its results don't depend on file order.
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
const { InlineChat } = await import("../../embed/inline-chat");
const { ComposerChat } = await import("../../embed/composer-chat");
const { parseConfigFromScript, resolveConfig } = await import(
	"../../embed/config"
);
const { CHAT_CHROME_RESET, HOST_TEXT_RESET } = await import(
	"../../embed/embed-css"
);
const { getOrCreateVisitorId } = await import("../../lib/visitor-context");
type ChatHandle = import("../../@types").ChatHandle;
type EmbedConfig = import("../../embed/config").EmbedConfig;
type WaniwaniChatProps = import("../waniwani-chat").WaniwaniChatProps;
type Overrides = import("../waniwani-chat").WaniwaniChatOverrides;

const API = "https://brand.mock/api/chat";
const SRC = resolve(import.meta.dir, "../..");

// ---------------------------------------------------------------------------
// Compile-time guard: every script option is a WaniwaniChat prop. Adding a
// field to `EmbedConfig` that neither the top-level props nor `overrides`
// carry turns this into a type error.
// ---------------------------------------------------------------------------
type ReactKeys = keyof WaniwaniChatProps | keyof Overrides;
type MissingFromReact = Exclude<keyof EmbedConfig, ReactKeys>;
const everyOptionIsAProp: [MissingFromReact] extends [never] ? true : false =
	true;

// Every attribute the script tag reads, with a value that sets it.
const ALL_ATTRIBUTES: Record<string, string> = {
	"data-token": "wwp_test",
	"data-api": API,
	"data-channel-id": "chan_1",
	"data-visitor-id": "visitor-1",
	"data-consent": "granted",
	"data-mcp-server-url": "https://brand.mock/mcp",
	"data-webmcp": "false",
	"data-agent-beacon": "true",
	"data-mode": "composer",
	"data-panel-layout": "sidebar",
	"data-panel-dockable": "true",
	"data-panel-history": "true",
	"data-theme": "light",
	"data-assistant-bubble": "true",
	"data-composer-variant": "outline",
	"data-composer-size": "lg",
	"data-composer-suggestions": "false",
	"data-composer-align": "center",
	"data-composer-trigger": "true",
	"data-composer-mobile-trigger": "false",
	"data-send-icon": "right",
	"data-suggestions-position": "after-message",
	"data-suggestions-layout": "single-row",
	"data-menu": "new-chat,restart",
	"data-restart-confirm": "true",
	"data-show-table-toolbar": "false",
	"data-launcher-text": "Ask us",
	"data-appear-delay": "0",
	"data-hide-at-bottom": "false",
	"data-dock-chips-trigger": "hover,scroll",
	"data-dock-click": "open",
	"data-dock-glow": "false",
	"data-dock-pointer-vars": "true",
	"data-dock-readonly-mobile": "true",
	"data-avatar": "https://brand.mock/a.png",
	"data-avatar-slots": "welcome,header",
	"data-avatar-intro": "https://brand.mock/intro.gif",
	"data-avatar-intro-duration": "3000",
	"data-welcome-title": "Hi there",
	"data-welcome-subtitle": "One|Two",
	"data-welcome-subtitle-rotate": "2000",
	"data-welcome-message": "Hello",
	"data-title": "Support",
	"data-placeholder": "Ask anything",
	"data-suggestions": "Plans,Pricing",
	"data-disclaimer": "AI answers",
	"data-locale": "fr",
	"data-messages": '{"menu":{"restart":"Recommencer"}}',
	"data-messages-url": "https://brand.mock/messages.json",
	"data-css": "https://brand.mock/widget.css",
	"data-height": "600",
	"data-hide-header": "true",
	"data-hide-powered-by": "true",
	"data-enable-thread-history": "true",
	"data-show-tool-calls": "titles-only",
	"data-disable-page-view": "true",
};

const realFetch = globalThis.fetch;
const realRequestAnimationFrame = globalThis.requestAnimationFrame;
const roots: ReturnType<typeof createRoot>[] = [];
const nodes: HTMLElement[] = [];

beforeEach(() => {
	globalThis.requestAnimationFrame = (() => 0) as typeof requestAnimationFrame;
	sentTexts.length = 0;
	globalThis.fetch = (async () =>
		new Response("{}", {
			status: 200,
			headers: { "Content-Type": "application/json" },
		})) as unknown as typeof fetch;
	win.sessionStorage.clear();
	win.localStorage.clear();
});

afterEach(() => {
	for (const root of roots.splice(0)) {
		act(() => root.unmount());
	}
	for (const node of nodes.splice(0)) {
		node.remove();
	}
	globalThis.fetch = realFetch;
	globalThis.requestAnimationFrame = realRequestAnimationFrame;
});

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function freshNode(): HTMLElement {
	const node = document.createElement("div");
	document.body.appendChild(node);
	nodes.push(node);
	return node;
}

async function mount(element: ReturnType<typeof createElement>) {
	const node = freshNode();
	const root = createRoot(node);
	roots.push(root);
	await act(async () => {
		root.render(element);
	});
	await act(async () => {
		await wait(30);
	});
	return node;
}

/** React's `useId` values depend on tree position, not on what renders. */
function normalize(html: string | undefined): string {
	return (html ?? "").replace(/="[^"]*(?:«|»|:r|_r_)[^"]*"/g, '="ID"');
}

const BASE: Overrides = { api: API, locale: "en", disablePageView: true };

/** The config `embed.ts` hands its surface for these options. */
function scriptConfig(options: Overrides): {
	config: EmbedConfig;
	programmatic: Partial<EmbedConfig>;
} {
	const programmatic = {
		...overridesToConfig(options),
		token: "wwp_test",
		channelId: "chan_1",
	};
	return { config: resolveConfig(programmatic), programmatic };
}

describe("options", () => {
	test("every EmbedConfig field is a WaniwaniChat prop (compile-time guard)", () => {
		expect(everyOptionIsAProp).toBe(true);
	});

	test("the test covers every data-* attribute the script reads", () => {
		const source = readFileSync(resolve(SRC, "embed/config.ts"), "utf-8");
		const read = new Set(
			source.match(/"data-[a-z-]+"/g)?.map((a) => a.slice(1, -1)),
		);
		for (const attr of read) {
			expect(Object.keys(ALL_ATTRIBUTES)).toContain(attr);
		}
	});

	test("a script tag with every attribute and the same options as overrides resolve to the same config", () => {
		const script = document.createElement("script");
		for (const [name, value] of Object.entries(ALL_ATTRIBUTES)) {
			script.setAttribute(name, value);
		}
		const parsed = parseConfigFromScript(
			script as unknown as HTMLScriptElement,
		);
		const { token, channelId, visitorId, consent, ...rest } = parsed;
		// Type-checks: what the script parses is what `overrides` accepts.
		const overrides: Overrides = rest;
		const fromReact = resolveConfig({
			...overridesToConfig(overrides),
			token,
			channelId,
			visitorId,
			consent,
		});
		const fromScript = resolveConfig(undefined, undefined, parsed);
		expect(fromReact).toEqual(fromScript);
		// Every attribute produced a field (three are folded into objects).
		expect(Object.keys(parsed).length).toBeGreaterThan(40);
	});
});

describe("same render as the script's surface", () => {
	test("inline", async () => {
		const options: Overrides = {
			...BASE,
			title: "Support",
			sendIcon: "right",
			menu: ["new-chat", "restart"],
			welcomeTitle: "Hi there",
			welcomeSubtitle: ["One", "Two"],
			suggestions: ["Plans", "Pricing"],
			appearance: { theme: "light", variables: { primaryColor: "#2a2e60" } },
		};
		const { config, programmatic } = scriptConfig(options);
		const script = await mount(
			createElement(InlineChat, { config, programmatic }),
		);
		const react = await mount(
			createElement(WaniwaniChat, {
				token: "wwp_test",
				channelId: "chan_1",
				overrides: options,
			}),
		);
		const scriptRoot = script.querySelector(".ww-root");
		expect(scriptRoot).not.toBeNull();
		// The script's welcome options reached the chat.
		expect(scriptRoot?.textContent).toContain("Hi there");
		expect(normalize(react.querySelector(".ww-root")?.outerHTML)).toBe(
			normalize(scriptRoot?.outerHTML),
		);
	});

	test("composer and its sidebar panel", async () => {
		const options: Overrides = {
			...BASE,
			mode: "composer",
			panelLayout: "sidebar",
			composer: { variant: "outline" },
			sendIcon: "right",
			appearance: { theme: "light", variables: { primaryColor: "#2a2e60" } },
		};
		const { config, programmatic } = scriptConfig(options);
		const panelContainer = freshNode();
		const script = await mount(
			createElement(ComposerChat, { config, programmatic, panelContainer }),
		);
		const react = await mount(
			createElement(WaniwaniChat, {
				token: "wwp_test",
				channelId: "chan_1",
				overrides: options,
			}),
		);
		const composer = '[data-waniwani-composer="input"]';
		expect(script.querySelector(composer)).not.toBeNull();
		expect(normalize(react.querySelector(composer)?.outerHTML)).toBe(
			normalize(script.querySelector(composer)?.outerHTML),
		);
		const overlay = document.querySelector("[data-waniwani-overlay]");
		const panel = '[data-waniwani-floating="panel"]';
		expect(panelContainer.querySelector(panel)).not.toBeNull();
		expect(overlay?.querySelector(panel)).not.toBeNull();
		expect(normalize(overlay?.querySelector(panel)?.outerHTML)).toBe(
			normalize(panelContainer.querySelector(panel)?.outerHTML),
		);
	});
});

describe("same CSS as the script's shadow root", () => {
	const css = readFileSync(resolve(SRC, "tailwind.css"), "utf-8");

	function declarations(selector: string): string {
		const start = css.indexOf(`${selector} {`);
		expect(start).toBeGreaterThan(-1);
		const body = css.slice(
			css.indexOf("{", start) + 1,
			css.indexOf("}", start),
		);
		return body.replace(/\s+/g, "").replace(/;$/, "");
	}

	function bodyOf(rule: string): string {
		return rule.slice(rule.indexOf("{") + 1, rule.lastIndexOf("}"));
	}

	test("the wrapper and the overlay get the script's :host text reset", () => {
		expect(
			declarations(
				":where([data-waniwani-container], [data-waniwani-overlay])",
			),
		).toBe(bodyOf(HOST_TEXT_RESET));
	});

	test("the chat roots inside them get the script's chrome reset", () => {
		expect(
			declarations(
				":where([data-waniwani-container], [data-waniwani-overlay]) [data-waniwani-chat]",
			),
		).toBe(bodyOf(CHAT_CHROME_RESET));
	});
});

describe("same container and services as init()", () => {
	test("the inline wrapper takes the script container's height, card shape and appearance bridge", async () => {
		const react = await mount(
			createElement(WaniwaniChat, {
				token: "wwp_test",
				overrides: {
					...BASE,
					height: "600",
					appearance: { theme: "light", variables: { borderWidth: 2 } },
				},
			}),
		);
		const wrapper = react.querySelector<HTMLElement>(
			'[data-waniwani-container="inline"]',
		);
		expect(wrapper?.style.height).toBe("600px");
		expect(wrapper?.style.getPropertyValue("--ww-border-width")).toBe("2px");
		expect(
			document.getElementById("waniwani-chat-defaults")?.textContent,
		).toContain('[data-waniwani-container="inline"]');
		expect(document.getElementById("waniwani-chat-chrome")).not.toBeNull();
	});

	test("css loads the stylesheet, and unmount removes it", async () => {
		await mount(
			createElement(WaniwaniChat, {
				token: "wwp_test",
				overrides: { ...BASE, css: "https://brand.mock/widget.css" },
			}),
		);
		const link = document.head.querySelector(
			'link[href="https://brand.mock/widget.css"]',
		);
		expect(link).not.toBeNull();
		for (const root of roots.splice(0)) {
			act(() => root.unmount());
		}
		expect(link?.isConnected).toBe(false);
	});

	test('mode "off" renders nothing and keeps the ref working', async () => {
		const ref = createRef<ChatHandle>();
		const react = await mount(
			createElement(WaniwaniChat, {
				ref,
				token: "wwp_test",
				overrides: { ...BASE, mode: "off" },
			}),
		);
		expect(react.childElementCount).toBe(0);
		expect(typeof ref.current?.track).toBe("function");
		expect(ref.current?.messages).toEqual([]);
	});

	test("the ref has the script's open, close, toggle and visitor id controls", async () => {
		const ref = createRef<ChatHandle>();
		await mount(
			createElement(WaniwaniChat, {
				ref,
				token: "wwp_test",
				overrides: { ...BASE, mode: "composer", panelLayout: "sidebar" },
			}),
		);
		const panel = () =>
			document
				.querySelector(
					'[data-waniwani-overlay] [data-waniwani-floating="panel"]',
				)
				?.getAttribute("data-state");
		expect(panel()).toBe("hidden");
		await act(async () => {
			ref.current?.open?.();
		});
		await act(async () => {
			await wait(30);
		});
		expect(panel()).not.toBe("hidden");
		await act(async () => {
			ref.current?.close?.();
		});
		await act(async () => {
			await wait(400);
		});
		expect(panel()).toBe("hidden");
		expect(ref.current?.setVisitorId?.("amp-1")).toBe("amp-1");
		expect(ref.current?.getVisitorId?.()).toBe("amp-1");
		expect(getOrCreateVisitorId()).toBe("amp-1");
	});
});

describe("a press outside the open panel closes it", () => {
	const panelState = () =>
		document
			.querySelector('[data-waniwani-overlay] [data-waniwani-floating="panel"]')
			?.getAttribute("data-state");

	function press(target: EventTarget) {
		target.dispatchEvent(
			new win.PointerEvent("pointerdown", {
				bubbles: true,
				composed: true,
			}) as never,
		);
	}

	for (const mode of ["composer", "floating"] as const) {
		for (const panelLayout of ["sidebar", "modal"] as const) {
			test(`${mode}, ${panelLayout}`, async () => {
				const ref = createRef<ChatHandle>();
				await mount(
					createElement(WaniwaniChat, {
						ref,
						token: "wwp_test",
						overrides: { ...BASE, mode, panelLayout, appearDelay: 0 },
					}),
				);
				await act(async () => {
					ref.current?.open?.();
				});
				await act(async () => {
					await wait(30);
				});
				expect(panelState()).not.toBe("hidden");

				// Inside the panel: stays open.
				const panel = document.querySelector<HTMLElement>(
					'[data-waniwani-overlay] [data-waniwani-floating="panel"]',
				);
				await act(async () => {
					press(panel?.querySelector(".ww-root") ?? (panel as HTMLElement));
				});
				await act(async () => {
					await wait(30);
				});
				expect(panelState()).not.toBe("hidden");

				// On the host page: closes.
				await act(async () => {
					press(document.body);
				});
				await act(async () => {
					await wait(400);
				});
				expect(panelState()).toBe("hidden");
			});
		}
	}

	test("the same component the script mounts closes too", async () => {
		const options: Overrides = {
			...BASE,
			mode: "composer",
			panelLayout: "sidebar",
		};
		const { config, programmatic } = scriptConfig(options);
		const panelContainer = freshNode();
		const ref =
			createRef<import("../../embed/composer-chat").ComposerChatHandle>();
		await mount(
			createElement(ComposerChat, {
				ref,
				config,
				programmatic,
				panelContainer,
			}),
		);
		const state = () =>
			panelContainer
				.querySelector('[data-waniwani-floating="panel"]')
				?.getAttribute("data-state");
		await act(async () => {
			ref.current?.open();
		});
		await act(async () => {
			await wait(30);
		});
		expect(state()).not.toBe("hidden");
		await act(async () => {
			press(document.body);
		});
		await act(async () => {
			await wait(400);
		});
		expect(state()).toBe("hidden");
	});
});

describe("same class strings as the script", () => {
	test("cn joins conflicting utilities in order, as embed.js always has", async () => {
		const { cn } = await import("../../lib/utils");
		expect(cn("ww:px-4 ww:py-2", "ww:px-0.5 ww:pt-2.5")).toBe(
			"ww:px-4 ww:py-2 ww:px-0.5 ww:pt-2.5",
		);
	});

	test("both builds replace tailwind-merge with the same join", () => {
		const config = readFileSync(resolve(SRC, "../tsup.config.ts"), "utf-8");
		const aliases = config.match(
			/"tailwind-merge": "\.\/src\/embed\/shims\/tailwind-merge\.ts"/g,
		);
		expect(aliases?.length).toBe(2);
	});
});

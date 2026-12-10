import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { UIMessage, UIMessageChunk } from "ai";
import { readUIMessageStream } from "ai";
import { Window } from "happy-dom";

const win = new Window({ url: "https://shop.example.com" });
for (const key of [
	"document",
	"navigator",
	"HTMLElement",
	"HTMLDivElement",
	"MutationObserver",
	"customElements",
	"Element",
	"Node",
	"Text",
	"Comment",
	"DocumentFragment",
	"Event",
	"CustomEvent",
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

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
type Root = ReturnType<typeof createRoot>;

const { MessageList, toolLabel } = await import("./message-list");
const { WidgetEventsProvider } = await import("../embed/widget-events-context");
const { createWidgetEventEmitter } = await import("../embed/widget-events");
type WidgetEvent = import("../embed/widget-events").WidgetEvent;
type LinkTracking = import("../lib/link-tracking").LinkTracking;

const PDF = {
	documentId: "doc_pdf",
	filename: "policy.pdf",
	mediaType: "application/pdf",
};

let root: Root;
let container: HTMLElement;

beforeEach(() => {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => {
		root.unmount();
	});
	container.remove();
});

function userTurn(metadata?: unknown): UIMessage {
	return {
		id: "m1",
		role: "user",
		parts: [{ type: "text", text: "read this and tell me the excess" }],
		metadata,
	};
}

function render(messages: UIMessage[]) {
	act(() => {
		root.render(
			createElement(MessageList, { messages, status: "ready" as const }),
		);
	});
}

function documentTiles(): Element[] {
	return Array.from(container.querySelectorAll("[aria-label]"));
}

function bubble(): Element {
	const found = container.querySelector(".ww-bubble");
	if (!found) {
		throw new Error("no message bubble rendered");
	}
	return found;
}

/** Position in document order, so "before" is a claim about the rendered DOM. */
function domIndex(element: Element): number {
	return Array.from(container.querySelectorAll("*")).indexOf(element);
}

describe("MessageList — a turn that carried documents says so", () => {
	test("metadata documents render one tile each, with the filename and kind", () => {
		render([
			userTurn({
				documents: [
					PDF,
					{
						documentId: "doc_img",
						filename: "scan.png",
						mediaType: "image/png",
					},
				],
			}),
		]);

		expect(
			documentTiles().map((tile) => tile.getAttribute("aria-label")),
		).toEqual(["policy.pdf, PDF", "scan.png, Image"]);
	});

	test("a turn with no metadata renders no tile", () => {
		render([userTurn()]);

		expect(documentTiles()).toEqual([]);
		expect(bubble().textContent).toContain("read this");
	});

	test("metadata that carries no usable documents renders no tile", () => {
		for (const metadata of [
			{},
			{ documents: [] },
			{ documents: "policy.pdf" },
			{ documents: [{ filename: "policy.pdf" }] },
			{ modelContext: { excess: 500 } },
		]) {
			render([userTurn(metadata)]);
			expect(documentTiles()).toEqual([]);
		}
	});

	test("the tile sits before the bubble and outside it", () => {
		render([userTurn({ documents: [PDF] })]);

		const tile = documentTiles()[0];
		if (!tile) {
			throw new Error("no document tile rendered");
		}

		expect(domIndex(tile)).toBeLessThan(domIndex(bubble()));
		expect(bubble().contains(tile)).toBe(false);
	});

	test("the text still lands in the bubble, not beside the tiles", () => {
		render([userTurn({ documents: [PDF] })]);

		expect(bubble().textContent).toContain("read this and tell me the excess");
		expect(bubble().textContent).not.toContain("policy.pdf");
	});

	test("the bytes never enter the transcript — the tile is the only trace", () => {
		render([userTurn({ documents: [PDF] })]);

		expect(container.innerHTML).not.toContain("base64");
		expect(container.querySelector("img")).toBeNull();
	});
});

/** The assistant message AI SDK 7 builds from `chunks`, as `useChat` holds it once the stream ends. */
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
	app: {
		resourceUri: "ui://acme/card.html",
		mimeType: "text/html;profile=mcp-app",
	},
};

describe("MessageList — parts an AI SDK 7 server adds", () => {
	test("the answer renders after a custom part, and the parts the chat does not draw stay out", async () => {
		const assistant = await assistantFrom([
			{ type: "start", messageId: "a1" },
			{ type: "start-step" },
			{ type: "custom", kind: "anthropic.message_start" },
			{ type: "text-start", id: "t1" },
			{ type: "text-delta", id: "t1", delta: "The excess is 150 EUR." },
			{ type: "text-end", id: "t1", citations: [] },
			{
				type: "reasoning-file",
				mediaType: "image/png",
				url: "data:image/png;base64,AA==",
			},
			{
				type: "steering-message",
				id: "s1",
				parts: [{ type: "text", text: "a steering note" }],
			},
			{ type: "data-future-widget", data: { note: "a part type from later" } },
			{ type: "finish-step" },
			{ type: "finish", finishReason: "interrupted" },
		]);
		expect(assistant.parts.map((p) => p.type)).toEqual([
			"step-start",
			"custom",
			"text",
			"reasoning-file",
			"steering-message",
			"data-future-widget",
		]);

		render([userTurn(), assistant]);

		const bubbles = container.querySelectorAll(
			".ww-message-assistant .ww-bubble",
		);
		expect(bubbles).toHaveLength(1);
		expect(bubbles[0].textContent).toBe("The excess is 150 EUR.");
		expect(container.querySelectorAll("img")).toHaveLength(0);
		expect(container.textContent).not.toContain("a steering note");
		expect(container.textContent).not.toContain("a part type from later");
	});

	test("a tool call that carries toolMetadata shows its title and mounts its widget", async () => {
		const assistant = await assistantFrom([
			{ type: "start", messageId: "a1" },
			{ type: "start-step" },
			{ type: "custom", kind: "anthropic.message_start" },
			{
				type: "tool-input-start",
				toolCallId: "call_1",
				toolName: "show_card",
				dynamic: true,
				inputEncoding: "json",
				title: "Show card",
				toolMetadata: CARD_METADATA,
			},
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
					_meta: { ui: { resourceUri: "ui://acme/card.html" } },
				},
				toolMetadata: CARD_METADATA,
			},
			{ type: "finish-step" },
			{ type: "finish", finishReason: "stop" },
		]);

		act(() => {
			root.render(
				createElement(MessageList, {
					messages: [userTurn(), assistant],
					status: "ready",
					resourceEndpoint: "https://shop.example.com/api/waniwani/resource",
				}),
			);
		});

		expect(container.textContent).toContain("Show card");
		const widgets = container.querySelectorAll(".ww-widget");
		expect(widgets).toHaveLength(1);
		expect(widgets[0].getAttribute("data-display-mode")).toBe("inline");
	});
});

describe("MessageList — a widget that opens a link", () => {
	const opened: string[] = [];
	const originalOpen = win.open;
	beforeEach(() => {
		opened.length = 0;
		// biome-ignore lint/suspicious/noExplicitAny: test setup
		(win as any).open = (url: string) => {
			opened.push(url);
			return null;
		};
	});
	afterEach(() => {
		win.open = originalOpen;
	});

	/** Mounts the card widget and has its frame send `ui/open-link`, the request a widget button makes. */
	async function openLinkFromWidget(
		url: string,
		linkTracking?: LinkTracking,
	): Promise<WidgetEvent[]> {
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
					_meta: { ui: { resourceUri: "ui://acme/card.html" } },
				},
				toolMetadata: CARD_METADATA,
			},
			{ type: "finish-step" },
			{ type: "finish", finishReason: "stop" },
		]);
		const emitter = createWidgetEventEmitter({ mode: "inline" });
		const events: WidgetEvent[] = [];
		emitter.subscribe((event) => events.push(event));

		await act(async () => {
			root.render(
				createElement(
					WidgetEventsProvider,
					{ value: emitter },
					createElement(MessageList, {
						messages: [userTurn(), assistant],
						status: "ready",
						resourceEndpoint: "https://shop.example.com/api/waniwani/resource",
						linkTracking,
					}),
				),
			);
		});

		const iframe = container.querySelector("iframe");
		if (!iframe?.contentWindow) {
			throw new Error("the widget frame did not mount");
		}
		const request = new win.MessageEvent("message", {
			data: {
				jsonrpc: "2.0",
				id: 7,
				method: "ui/open-link",
				params: { url },
			},
			// biome-ignore lint/suspicious/noExplicitAny: happy-dom's window type
			source: iframe.contentWindow as any,
		});
		await act(async () => {
			win.dispatchEvent(request);
		});
		return events.filter((event) => event.name === "link.clicked");
	}

	test("the link opens and link.clicked reports its address", async () => {
		const clicks = await openLinkFromWidget("https://partner.com/depot?id=4");

		expect(opened).toEqual(["https://partner.com/depot?id=4"]);
		expect(clicks).toHaveLength(1);
		expect(clicks[0]).toMatchObject({
			name: "link.clicked",
			mode: "inline",
			properties: { url: "https://partner.com/depot?id=4" },
		});
	});

	test("with link tracking, link.clicked reports the tagged address that opened", async () => {
		const clicks = await openLinkFromWidget("https://partner.com/depot?id=4", {
			allLinks: "utm_source=example.fr&utm_medium=referral",
			sameSiteLinks: "utm_source=chat",
		});

		const tagged =
			"https://partner.com/depot?id=4&utm_source=example.fr&utm_medium=referral";
		expect(opened).toEqual([tagged]);
		expect(clicks).toHaveLength(1);
		expect(clicks[0]).toMatchObject({ properties: { url: tagged } });
	});

	test("a javascript: address neither opens nor reports a click", async () => {
		const clicks = await openLinkFromWidget("javascript:alert(1)");

		expect(opened).toEqual([]);
		expect(clicks).toEqual([]);
	});
});

describe("toolLabel", () => {
	test("the channel's text wins over the tool title and name", () => {
		expect(
			toolLabel(
				{ toolName: "home_quote", title: "Devis habitation" },
				{ home_quote: "Calcul de votre devis" },
			),
		).toBe("Calcul de votre devis");
	});

	test("falls back to the tool title, then to the name in words", () => {
		expect(toolLabel({ toolName: "home_quote", title: "Devis" }, {})).toBe(
			"Devis",
		);
		expect(toolLabel({ toolName: "home_quote" }, undefined)).toBe("Home quote");
		expect(toolLabel({ toolName: "home_quote" }, { home_quote: "  " })).toBe(
			"Home quote",
		);
	});
});

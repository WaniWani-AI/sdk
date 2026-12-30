import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { __resetConsent, setConsent } from "@waniwani/core/shared/consent";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { Window } from "happy-dom";

// biome-ignore lint/suspicious/noExplicitAny: test setup
(globalThis as any).indexedDB = new IDBFactory();
// biome-ignore lint/suspicious/noExplicitAny: test setup
(globalThis as any).IDBKeyRange = IDBKeyRange;

const win = new Window({ url: "https://localhost" });
for (const key of [
	"document",
	"navigator",
	"localStorage",
	"sessionStorage",
	"screen",
	"location",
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
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const React = await import("react");
const { act, createElement } = React;
const { createRoot } = await import("react-dom/client");
type Root = ReturnType<typeof createRoot>;
type UIMessage = import("ai").UIMessage;

function textMessage(id: string, role: "user" | "assistant", text: string) {
	const message: UIMessage = { id, role, parts: [{ type: "text", text }] };
	return message;
}

// A `useChat` that holds its messages in React state, so what the engine shows
// is observable through `engine.messages`.
// @ts-expect-error -- bun:test `mock.module` exists at runtime but has no TS type
mock.module("@ai-sdk/react", () => ({
	useChat(opts: { messages?: UIMessage[] }) {
		const [messages, setMessages] = React.useState<UIMessage[]>(
			opts.messages ?? [],
		);
		const sendMessage = React.useCallback((input: { text?: string }) => {
			setMessages((current) => [
				...current,
				textMessage(
					`sent_${current.length}`,
					"user",
					typeof input?.text === "string" ? input.text : "",
				),
			]);
		}, []);
		return {
			messages,
			sendMessage,
			setMessages,
			status: "ready",
			stop: async () => {},
		};
	},
}));

// @ts-expect-error -- bun:test `mock.module` exists at runtime but has no TS type
mock.module("../lib/lenient-chat-transport", () => ({
	LenientChatTransport: class {},
}));

const originalFetch = globalThis.fetch;
beforeEach(() => {
	globalThis.fetch = mock(async () =>
		Response.json({ tools: [] }),
	) as unknown as typeof fetch;
});
afterEach(() => {
	globalThis.fetch = originalFetch;
});

const { useChatEngine } = await import("./use-chat-engine");
type HookReturn = ReturnType<typeof useChatEngine>;

const { listThreads, upsertThread } = await import("../lib/thread-store");
const { getOrCreateVisitorId } = await import("../lib/visitor-context");

function Harness({ resultRef }: { resultRef: { current: HookReturn | null } }) {
	resultRef.current = useChatEngine({
		api: "/api/waniwani",
		skipRemoteConfig: true,
		enableThreadHistory: true,
	});
	return null;
}

let root: Root;
let container: HTMLElement;
const hookRef: { current: HookReturn | null } = { current: null };

const engine = (): HookReturn => {
	if (!hookRef.current) {
		throw new Error("engine not mounted");
	}
	return hookRef.current;
};
const settle = (ms = 40) =>
	act(async () => {
		await new Promise((r) => setTimeout(r, ms));
	});
async function mount() {
	act(() => root.render(createElement(Harness, { resultRef: hookRef })));
	await settle();
}
const texts = () =>
	engine().messages.map((m) =>
		m.parts.map((p) => (p.type === "text" ? p.text : "")).join(""),
	);
async function answer(consent: "granted" | "pending" | "denied") {
	await act(async () => {
		setConsent(consent);
	});
	await settle();
}
async function send(text: string) {
	act(() => {
		engine().handleSubmit({ text, files: [] });
	});
	// Longer than the debounce before a conversation is saved.
	await settle(350);
}

beforeEach(async () => {
	__resetConsent();
	localStorage.clear();
	// biome-ignore lint/suspicious/noExplicitAny: test setup
	(globalThis as any).indexedDB = new IDBFactory();
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	const now = new Date().toISOString();
	await upsertThread({
		threadId: "earlier",
		visitorId: getOrCreateVisitorId(),
		title: "Earlier",
		messages: [textMessage("m1", "user", "my old question")],
		sessionId: "session-earlier",
		createdAt: now,
		updatedAt: now,
	});
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	__resetConsent();
	localStorage.clear();
});

describe("useChatEngine: saved conversations follow consent", () => {
	test("pending hides them, and granted brings the last one back into an empty chat", async () => {
		setConsent("pending");
		await mount();
		expect(engine().enableThreadHistory).toBe(false);
		expect(engine().threads).toEqual([]);
		expect(texts()).toEqual([]);

		await answer("granted");
		expect(engine().enableThreadHistory).toBe(true);
		expect(texts()).toEqual(["my old question"]);
		expect(engine().sessionId).toBe("session-earlier");
		expect(engine().threads).toHaveLength(1);
	});

	test("a conversation started while pending stays on screen and is saved on grant", async () => {
		setConsent("pending");
		await mount();
		await send("new question");
		await answer("granted");
		await settle(350);

		expect(texts()).toEqual(["new question"]);
		const saved = await listThreads(getOrCreateVisitorId());
		expect(saved.map((t) => t.messages.length).sort()).toEqual([1, 1]);
		expect(engine().threads).toHaveLength(2);
	});

	test("denied keeps the conversation on screen, empties the list and saves nothing more", async () => {
		await mount();
		expect(texts()).toEqual(["my old question"]);

		await answer("denied");
		await send("still here");

		expect(texts()).toEqual(["my old question", "still here"]);
		expect(engine().sessionId).toBe("session-earlier");
		expect(engine().threads).toEqual([]);
		expect(await indexedDB.databases()).toEqual([]);
	});

	for (const state of ["pending", "denied"] as const) {
		test(`a conversation started after a reset while ${state} is saved as a new one`, async () => {
			await mount();
			await answer(state);
			act(() => engine().reset());
			await send("new question");
			await answer("granted");
			await settle(350);

			const saved = await listThreads(getOrCreateVisitorId());
			const added = saved.filter((t) => t.threadId !== "earlier");
			expect(added.map((t) => t.title)).toEqual(["new question"]);
			// `denied` deleted the earlier one; `pending` must leave it as it was.
			expect(
				saved
					.filter((t) => t.threadId === "earlier")
					.map((t) => t.messages.map((m) => m.id)),
			).toEqual(state === "pending" ? [["m1"]] : []);
		});
	}

	test("consent given again saves the conversation on screen under the new id", async () => {
		await mount();
		await answer("denied");
		await answer("granted");
		await settle(350);

		const saved = await listThreads(getOrCreateVisitorId());
		expect(saved.map((t) => t.threadId)).toEqual(["earlier"]);
	});
});

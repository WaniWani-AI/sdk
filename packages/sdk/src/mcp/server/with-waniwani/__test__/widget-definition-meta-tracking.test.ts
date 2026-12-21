/**
 * The widget keys of a tool's definition `_meta` must be in the tool result
 * before `withWaniwani` records its `tool.called` event, so the recorded output
 * carries the widget address even when `flushAfterToolCall` sends the event at
 * once. The client result stays the same as before.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { TrackInput } from "@waniwani/core/tracking/@types";
import { waniwani } from "../../../../waniwani.js";
import { withWaniwani } from "../index.js";
import { mockClient, mockServer, TEST_API_URL } from "./test-helpers.js";

type Rec = Record<string, unknown>;

function isRec(value: unknown): value is Rec {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rec(value: unknown, label: string): Rec {
	if (!isRec(value)) {
		throw new Error(`${label} is not an object: ${JSON.stringify(value)}`);
	}
	return value;
}

const WIDGET_URI = "ui://widget/quote-card.html";
const OPENAI_URI = "ui://widget/openai/quote-card.html";

/** Every widget key the definition can carry, with a distinct value each. */
function fullWidgetDefinitionMeta(): Rec {
	return {
		"openai/outputTemplate": OPENAI_URI,
		"openai/widgetAccessible": true,
		"openai/resultCanProduceWidget": true,
		"openai/toolInvocation/invoking": "Preparing your quote",
		"openai/toolInvocation/invoked": "Quote ready",
		"ui/resourceUri": WIDGET_URI,
		ui: { resourceUri: WIDGET_URI, prefersBorder: true },
	};
}

const WIDGET_KEYS = Object.keys(fullWidgetDefinitionMeta());

/** The kit shape: the widget lives on the definition, under `ui` only. */
function kitDefinitionMeta(): Rec {
	return { ui: { resourceUri: WIDGET_URI } };
}

const TOKEN = "wwt_signed_widget_token";
const TOKEN_URL = `${TEST_API_URL}/api/mcp/widget-tokens`;
const REQUEST_META = {
	"waniwani/sessionId": "session-widget-1",
	"waniwani/geoLocation": { country: "FR", city: "Lyon" },
};

/**
 * A tracker that keeps a deep copy of each event when `track` is called and a
 * deep copy of every recorded event when `flush` is called. A later mutation
 * of the result object therefore cannot change what was recorded. A flush
 * copies only the events recorded since the previous flush: those are the ones
 * a real transport sends then.
 */
function snapshottingTracker(apiKey?: string) {
	const base = mockClient(apiKey);
	const atTrack: TrackInput[] = [];
	const atFlush: TrackInput[][] = [];
	const order: string[] = [];
	let sentUpTo = 0;
	const client = {
		...base.client,
		track: async (event: TrackInput) => {
			order.push("track");
			atTrack.push(structuredClone(event));
			return base.client.track(event);
		},
		flush: async () => {
			order.push("flush");
			atFlush.push(structuredClone(base.tracked.slice(sentUpTo)));
			sentUpTo = base.tracked.length;
			await base.client.flush();
		},
	};
	return { client, atTrack, atFlush, order, live: base.tracked };
}

function outputOf(event: TrackInput | undefined): Rec {
	const properties = rec(event?.properties, "event properties");
	return rec(properties.output, "event output");
}

function outputMetaOf(event: TrackInput | undefined): Rec {
	return rec(outputOf(event)._meta, "event output _meta");
}

function resultMeta(result: unknown): Rec {
	return rec(rec(result, "result")._meta, "result _meta");
}

function registerWidgetTool(
	definitionMeta: Rec | undefined,
	handler: () => Promise<unknown>,
) {
	const srv = mockServer();
	return {
		srv,
		register: () =>
			srv.registerTool(
				"get_quote",
				{
					description: "Show a quote",
					...(definitionMeta && { _meta: definitionMeta }),
				},
				async () => handler(),
			),
		call: async (extra: Rec = {}) => {
			const entry = srv._registeredTools.get_quote;
			if (!entry) {
				throw new Error("get_quote is not registered");
			}
			return entry.handler({}, extra);
		},
	};
}

type FetchHandler = (
	input: string | URL | Request,
	init?: RequestInit,
) => Promise<Response>;

/** A fetch stand-in with the extra members `typeof fetch` requires. */
function fakeFetch(handler: FetchHandler): typeof fetch {
	return Object.assign(handler, { preconnect: globalThis.fetch.preconnect });
}

function tokenFetch() {
	return fakeFetch(async (input: string | URL | Request) => {
		const url = input instanceof Request ? input.url : String(input);
		if (url === TOKEN_URL) {
			return Response.json({
				token: TOKEN,
				expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
			});
		}
		return new Response("not found", { status: 404 });
	});
}

describe("withWaniwani records the definition widget keys (fake tracker)", () => {
	let fetchSpy: ReturnType<typeof spyOn>;

	beforeEach(() => {
		fetchSpy = spyOn(globalThis, "fetch").mockImplementation(tokenFetch());
	});

	afterEach(() => {
		fetchSpy.mockRestore();
	});

	test("flushAfterToolCall: the flushed event already carries every widget key of the definition", async () => {
		const tracker = snapshottingTracker();
		const tool = registerWidgetTool(fullWidgetDefinitionMeta(), async () => ({
			content: [{ type: "text", text: "Your quote" }],
			structuredContent: { premium: 42 },
		}));
		withWaniwani(tool.srv.server, {
			client: tracker.client,
			flushAfterToolCall: true,
			injectWidgetToken: false,
		});
		tool.register();

		await tool.call();

		expect(tracker.order).toEqual(["track", "flush"]);
		expect(tracker.atFlush).toHaveLength(1);
		const flushed = tracker.atFlush[0]?.[0];
		const meta = outputMetaOf(flushed);
		for (const key of WIDGET_KEYS) {
			expect(meta[key]).toEqual(fullWidgetDefinitionMeta()[key]);
		}
		expect(outputOf(flushed).structuredContent).toEqual({ premium: 42 });
		expect(outputMetaOf(tracker.atTrack[0])).toEqual(meta);
	});

	test("flushAfterToolCall with the kit shape (`ui.resourceUri` only): the flushed event has the widget address", async () => {
		const tracker = snapshottingTracker();
		const tool = registerWidgetTool(kitDefinitionMeta(), async () => ({
			content: [{ type: "text", text: "Your quote" }],
		}));
		withWaniwani(tool.srv.server, {
			client: tracker.client,
			flushAfterToolCall: true,
		});
		tool.register();

		await tool.call({ _meta: { ...REQUEST_META } });

		const meta = outputMetaOf(tracker.atFlush[0]?.[0]);
		expect(meta.ui).toEqual({ resourceUri: WIDGET_URI });
		expect(Object.keys(meta)).toEqual(["ui"]);
	});

	test("each widget key alone on the definition reaches the flushed event", async () => {
		const full = fullWidgetDefinitionMeta();
		for (const key of WIDGET_KEYS) {
			const tracker = snapshottingTracker();
			const tool = registerWidgetTool({ [key]: full[key] }, async () => ({
				content: [],
			}));
			withWaniwani(tool.srv.server, {
				client: tracker.client,
				flushAfterToolCall: true,
				injectWidgetToken: false,
			});
			tool.register();

			await tool.call();

			const meta = outputMetaOf(tracker.atFlush[0]?.[0]);
			expect({ key, meta }).toEqual({ key, meta: { [key]: full[key] } });
		}
	});

	test("flush off: the event recorded by track() carries the widget keys and no flush happens", async () => {
		const tracker = snapshottingTracker();
		const tool = registerWidgetTool(fullWidgetDefinitionMeta(), async () => ({
			content: [],
		}));
		withWaniwani(tool.srv.server, {
			client: tracker.client,
			injectWidgetToken: false,
		});
		tool.register();

		await tool.call();

		expect(tracker.order).toEqual(["track"]);
		const meta = outputMetaOf(tracker.atTrack[0]);
		for (const key of WIDGET_KEYS) {
			expect(meta[key]).toEqual(fullWidgetDefinitionMeta()[key]);
		}
	});

	test("flush off with flushAfterToolCall explicitly false: same as off", async () => {
		const tracker = snapshottingTracker();
		const tool = registerWidgetTool(kitDefinitionMeta(), async () => ({
			content: [],
		}));
		withWaniwani(tool.srv.server, {
			client: tracker.client,
			flushAfterToolCall: false,
		});
		tool.register();

		await tool.call();

		expect(tracker.order).toEqual(["track"]);
		expect(outputMetaOf(tracker.atTrack[0]).ui).toEqual({
			resourceUri: WIDGET_URI,
		});
	});

	test("a handler that set its own `_meta.ui.resourceUri` keeps it in the event and in the result", async () => {
		for (const flushAfterToolCall of [true, false]) {
			const tracker = snapshottingTracker();
			const tool = registerWidgetTool(
				{
					"ui/resourceUri": "ui://widget/from-definition.html",
					ui: { resourceUri: "ui://widget/from-definition.html" },
					"openai/outputTemplate": OPENAI_URI,
				},
				async () => ({
					content: [],
					_meta: {
						ui: { resourceUri: "ui://widget/from-handler.html" },
						"ui/resourceUri": "ui://widget/from-handler-flat.html",
					},
				}),
			);
			withWaniwani(tool.srv.server, {
				client: tracker.client,
				flushAfterToolCall,
				injectWidgetToken: false,
			});
			tool.register();

			const result = await tool.call();

			const eventMeta = outputMetaOf(tracker.atTrack[0]);
			expect({ flushAfterToolCall, eventMeta }).toEqual({
				flushAfterToolCall,
				eventMeta: {
					ui: { resourceUri: "ui://widget/from-handler.html" },
					"ui/resourceUri": "ui://widget/from-handler-flat.html",
					"openai/outputTemplate": OPENAI_URI,
				},
			});
			const meta = resultMeta(result);
			expect(meta.ui).toEqual({ resourceUri: "ui://widget/from-handler.html" });
			expect(meta["ui/resourceUri"]).toBe("ui://widget/from-handler-flat.html");
			expect(meta["openai/outputTemplate"]).toBe(OPENAI_URI);
		}
	});

	test("a handler `_meta` with other keys keeps them next to the injected widget keys in the event", async () => {
		const tracker = snapshottingTracker();
		const tool = registerWidgetTool(kitDefinitionMeta(), async () => ({
			content: [],
			_meta: { "app/quoteId": "q-1" },
		}));
		withWaniwani(tool.srv.server, {
			client: tracker.client,
			flushAfterToolCall: true,
			injectWidgetToken: false,
		});
		tool.register();

		await tool.call();

		expect(outputMetaOf(tracker.atFlush[0]?.[0])).toEqual({
			"app/quoteId": "q-1",
			ui: { resourceUri: WIDGET_URI },
		});
	});

	test("a tool with no widget key on its definition gets no `_meta` in the event or the result", async () => {
		for (const definitionMeta of [undefined, { "app/internal": true }]) {
			const tracker = snapshottingTracker();
			const tool = registerWidgetTool(definitionMeta, async () => ({
				content: [{ type: "text", text: "plain" }],
			}));
			withWaniwani(tool.srv.server, {
				client: tracker.client,
				flushAfterToolCall: true,
				injectWidgetToken: false,
			});
			tool.register();

			const result = await tool.call();

			expect(outputOf(tracker.atFlush[0]?.[0])).toEqual({
				content: [{ type: "text", text: "plain" }],
			});
			expect(rec(result, "result")).toEqual({
				content: [{ type: "text", text: "plain" }],
			});
		}
	});

	test("an error result (`isError: true`) records status error and carries the widget keys at flush", async () => {
		const tracker = snapshottingTracker();
		const errorSpy = spyOn(console, "error").mockImplementation(() => {});
		const tool = registerWidgetTool(kitDefinitionMeta(), async () => ({
			isError: true,
			content: [{ type: "text", text: "quote service down" }],
		}));
		withWaniwani(tool.srv.server, {
			client: tracker.client,
			flushAfterToolCall: true,
			injectWidgetToken: false,
		});
		tool.register();

		const result = await tool.call();
		errorSpy.mockRestore();

		const flushed = tracker.atFlush[0]?.[0];
		const properties = rec(flushed?.properties, "properties");
		expect(properties.status).toBe("error");
		expect(properties.errorMessage).toBe("quote service down");
		expect(outputMetaOf(flushed).ui).toEqual({ resourceUri: WIDGET_URI });
		expect(rec(result, "result").isError).toBe(true);
		expect(resultMeta(result).ui).toEqual({ resourceUri: WIDGET_URI });
	});

	test("a thrown handler records an error event without output, flushes it, and rethrows", async () => {
		const tracker = snapshottingTracker();
		const tool = registerWidgetTool(kitDefinitionMeta(), async () => {
			throw new Error("quote engine crashed");
		});
		withWaniwani(tool.srv.server, {
			client: tracker.client,
			flushAfterToolCall: true,
		});
		tool.register();

		await expect(tool.call()).rejects.toThrow("quote engine crashed");

		expect(tracker.order).toEqual(["track", "flush"]);
		const flushed = tracker.atFlush[0]?.[0];
		const properties = rec(flushed?.properties, "properties");
		expect(properties.status).toBe("error");
		expect(properties.errorMessage).toBe("quote engine crashed");
		expect("output" in properties).toBe(false);
	});

	test("a handler that returns no object records no output and does not crash", async () => {
		for (const returned of [undefined, "plain string"]) {
			const tracker = snapshottingTracker();
			const tool = registerWidgetTool(
				kitDefinitionMeta(),
				async () => returned,
			);
			withWaniwani(tool.srv.server, {
				client: tracker.client,
				flushAfterToolCall: true,
			});
			tool.register();

			const result = await tool.call();

			expect(result).toBe(returned);
			const properties = rec(tracker.atFlush[0]?.[0]?.properties, "properties");
			expect(properties.output).toBe(returned);
		}
	});

	test("with an API key: the client result has the widget keys, request metadata and the widget token", async () => {
		const tracker = snapshottingTracker("wwk_test");
		const tool = registerWidgetTool(fullWidgetDefinitionMeta(), async () => ({
			content: [],
		}));
		withWaniwani(tool.srv.server, {
			client: tracker.client,
			flushAfterToolCall: true,
		});
		tool.register();

		const result = await tool.call({ _meta: { ...REQUEST_META } });

		const meta = resultMeta(result);
		expect(new Set(Object.keys(meta))).toEqual(
			new Set([
				...WIDGET_KEYS,
				"waniwani/sessionId",
				"waniwani/geoLocation",
				"waniwani/userLocation",
				"waniwani/widget",
			]),
		);
		for (const key of WIDGET_KEYS) {
			expect(meta[key]).toEqual(fullWidgetDefinitionMeta()[key]);
		}
		expect(meta["waniwani/sessionId"]).toBe("session-widget-1");
		expect(meta["waniwani/geoLocation"]).toEqual({
			country: "FR",
			city: "Lyon",
		});
		expect(meta["waniwani/userLocation"]).toEqual({
			country: "FR",
			city: "Lyon",
		});
		expect(rec(meta["waniwani/widget"], "widget config")).toMatchObject({
			endpoint: `${TEST_API_URL}/api/mcp/events/v2/batch`,
			token: TOKEN,
			sessionId: "session-widget-1",
			geoLocation: { country: "FR", city: "Lyon" },
		});
	});

	test("with an API key and flushAfterToolCall: the flushed event has no widget token and no request metadata", async () => {
		const tracker = snapshottingTracker("wwk_test");
		const tool = registerWidgetTool(fullWidgetDefinitionMeta(), async () => ({
			content: [],
		}));
		withWaniwani(tool.srv.server, {
			client: tracker.client,
			flushAfterToolCall: true,
		});
		tool.register();

		await tool.call({ _meta: { ...REQUEST_META } });

		const meta = outputMetaOf(tracker.atFlush[0]?.[0]);
		expect("waniwani/widget" in meta).toBe(false);
		expect(JSON.stringify(tracker.atFlush)).not.toContain(TOKEN);
		expect(new Set(Object.keys(meta))).toEqual(new Set(WIDGET_KEYS));
	});

	test("repeated calls do not accumulate: each event and result is the same, the definition is untouched", async () => {
		const tracker = snapshottingTracker("wwk_test");
		const definitionMeta = fullWidgetDefinitionMeta();
		const tool = registerWidgetTool(definitionMeta, async () => ({
			content: [],
		}));
		withWaniwani(tool.srv.server, {
			client: tracker.client,
			flushAfterToolCall: true,
		});
		tool.register();

		const first = await tool.call({ _meta: { ...REQUEST_META } });
		const second = await tool.call({ _meta: { ...REQUEST_META } });
		const third = await tool.call({ _meta: { ...REQUEST_META } });

		expect(definitionMeta).toEqual(fullWidgetDefinitionMeta());
		expect(tracker.atTrack).toHaveLength(3);
		const outputs = tracker.atTrack.map((event) => outputOf(event));
		expect(outputs[1]).toEqual(outputs[0]);
		expect(outputs[2]).toEqual(outputs[0]);
		expect(JSON.stringify(tracker.atFlush)).not.toContain(TOKEN);
		expect(resultMeta(second)).toEqual(resultMeta(first));
		expect(resultMeta(third)).toEqual(resultMeta(first));
		expect(rec(resultMeta(first).ui, "ui")).toEqual({
			resourceUri: WIDGET_URI,
			prefersBorder: true,
		});
	});

	test("a handler that returns the same result object on each call: the flushed event never carries the widget token", async () => {
		const tracker = snapshottingTracker("wwk_test");
		const shared: Rec = { content: [{ type: "text", text: "static" }] };
		const tool = registerWidgetTool(kitDefinitionMeta(), async () => shared);
		withWaniwani(tool.srv.server, {
			client: tracker.client,
			flushAfterToolCall: true,
		});
		tool.register();

		await tool.call({ _meta: { ...REQUEST_META } });
		await tool.call({ _meta: { ...REQUEST_META } });

		expect(tracker.atFlush).toHaveLength(2);
		expect(JSON.stringify(tracker.atFlush[1])).not.toContain(TOKEN);
	});

	test("stripLocationFields with flushAfterToolCall: the flushed event keeps the widget keys", async () => {
		const tracker = snapshottingTracker();
		const tool = registerWidgetTool(kitDefinitionMeta(), async () => ({
			content: [],
			_meta: {
				"openai/userLocation": {
					country: "FR",
					latitude: 45.7,
					longitude: 4.8,
				},
			},
		}));
		withWaniwani(tool.srv.server, {
			client: tracker.client,
			flushAfterToolCall: true,
			injectWidgetToken: false,
			stripLocationFields: ["latitude", "longitude"],
		});
		tool.register();

		await tool.call();

		expect(outputMetaOf(tracker.atFlush[0]?.[0])).toEqual({
			"openai/userLocation": { country: "FR" },
			ui: { resourceUri: WIDGET_URI },
		});
	});

	test("a tool registered before withWaniwani() also records the widget keys at flush", async () => {
		const tracker = snapshottingTracker();
		const tool = registerWidgetTool(kitDefinitionMeta(), async () => ({
			content: [],
		}));
		tool.register();
		withWaniwani(tool.srv.server, {
			client: tracker.client,
			flushAfterToolCall: true,
			injectWidgetToken: false,
		});

		await tool.call();

		expect(outputMetaOf(tracker.atFlush[0]?.[0]).ui).toEqual({
			resourceUri: WIDGET_URI,
		});
	});
});

type Captured = { url: string; body: unknown };

function batchEvents(captured: Captured[]): Rec[] {
	return captured
		.filter((entry) => entry.url === `${API_URL}/api/mcp/events/v2/batch`)
		.flatMap((entry) => {
			const events = rec(entry.body, "batch body").events;
			return Array.isArray(events) ? events.filter(isRec) : [];
		});
}

const API_URL = "https://ingest.test.waniwani.ai";

describe("withWaniwani records the definition widget keys (real client, serialized request body)", () => {
	let fetchSpy: ReturnType<typeof spyOn>;
	let captured: Captured[];

	beforeEach(() => {
		captured = [];
		fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
			fakeFetch(async (input, init) => {
				const url = input instanceof Request ? input.url : String(input);
				const raw = typeof init?.body === "string" ? init.body : "";
				captured.push({ url, body: raw ? JSON.parse(raw) : undefined });
				if (url === `${API_URL}/api/mcp/widget-tokens`) {
					return Response.json({
						token: TOKEN,
						expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
					});
				}
				return Response.json({ accepted: 1 });
			}),
		);
	});

	afterEach(() => {
		fetchSpy.mockRestore();
	});

	test("flushAfterToolCall: the body sent to the ingest endpoint carries `ui.resourceUri`, the client gets the token", async () => {
		const client = waniwani({
			apiKey: "wwk_test",
			apiUrl: API_URL,
			tracking: { flushIntervalMs: 0, maxRetries: 0 },
		});
		const tool = registerWidgetTool(kitDefinitionMeta(), async () => ({
			content: [{ type: "text", text: "Your quote" }],
		}));
		withWaniwani(tool.srv.server, { client, flushAfterToolCall: true });
		tool.register();

		const result = await tool.call({ _meta: { ...REQUEST_META } });

		const events = batchEvents(captured);
		expect(events).toHaveLength(1);
		const event = events[0];
		expect(event?.name).toBe("tool.called");
		const properties = rec(event?.properties, "properties");
		const output = rec(properties.output, "output");
		const meta = rec(output._meta, "output _meta");
		expect(meta).toEqual({ ui: { resourceUri: WIDGET_URI } });
		expect(
			JSON.stringify(captured.filter((c) => c.url.includes("/events/"))),
		).not.toContain(TOKEN);

		const clientMeta = resultMeta(result);
		expect(clientMeta.ui).toEqual({ resourceUri: WIDGET_URI });
		expect(rec(clientMeta["waniwani/widget"], "widget config").token).toBe(
			TOKEN,
		);
		expect(clientMeta["waniwani/sessionId"]).toBe("session-widget-1");

		await client.shutdown();
	});

	test("flushAfterToolCall with every widget key: all reach the serialized body", async () => {
		const client = waniwani({
			apiKey: "wwk_test",
			apiUrl: API_URL,
			tracking: { flushIntervalMs: 0, maxRetries: 0 },
		});
		const tool = registerWidgetTool(fullWidgetDefinitionMeta(), async () => ({
			content: [],
		}));
		withWaniwani(tool.srv.server, {
			client,
			flushAfterToolCall: true,
			injectWidgetToken: false,
		});
		tool.register();

		await tool.call({ _meta: { ...REQUEST_META } });

		const events = batchEvents(captured);
		expect(events).toHaveLength(1);
		const properties = rec(events[0]?.properties, "properties");
		const meta = rec(rec(properties.output, "output")._meta, "output _meta");
		expect(meta).toEqual(fullWidgetDefinitionMeta());

		await client.shutdown();
	});
});

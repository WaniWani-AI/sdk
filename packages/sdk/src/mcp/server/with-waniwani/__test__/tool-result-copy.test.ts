/**
 * `withWaniwani` works on a copy of the handler's result. The recorded
 * `tool.called` output is the result as it was at tracking time (definition
 * widget keys plus the handler's own `_meta`), never the request metadata or
 * the signed widget config injected after tracking. The handler's object is
 * never mutated, the client result keeps the same content as before, and when
 * nothing is added the client gets the handler's own object back.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { TrackInput } from "@waniwani/core/tracking/@types";
import { waniwani } from "../../../../waniwani.js";
import { withWaniwani } from "../index.js";
import { mockClient, mockServer } from "./test-helpers.js";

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

const API_URL = "https://ingest.test.waniwani.ai";
const BATCH_URL = `${API_URL}/api/mcp/events/v2/batch`;
const TOKEN_URL = `${API_URL}/api/mcp/widget-tokens`;
const TOKEN = "wwt_signed_widget_token_copy";
const WIDGET_URI = "ui://widget/plan-card.html";
const GEO = { country: "FR", city: "Nantes" };
const REQUEST_META = {
	"waniwani/sessionId": "session-copy-1",
	"waniwani/geoLocation": GEO,
};
const INJECTED_AFTER_TRACKING = [
	"waniwani/sessionId",
	"waniwani/geoLocation",
	"waniwani/userLocation",
	"waniwani/widget",
];

function kitDefinitionMeta(): Rec {
	return { ui: { resourceUri: WIDGET_URI } };
}

function deepFreeze<T>(value: T): T {
	if (typeof value === "object" && value !== null) {
		for (const key of Reflect.ownKeys(value)) {
			deepFreeze(Reflect.get(value, key));
		}
		Object.freeze(value);
	}
	return value;
}

type FetchHandler = (
	input: string | URL | Request,
	init?: RequestInit,
) => Promise<Response>;

function fakeFetch(handler: FetchHandler): typeof fetch {
	return Object.assign(handler, { preconnect: globalThis.fetch.preconnect });
}

type Captured = { url: string; raw: string };

function installFetch(captured: Captured[]) {
	return spyOn(globalThis, "fetch").mockImplementation(
		fakeFetch(async (input, init) => {
			const url = input instanceof Request ? input.url : String(input);
			captured.push({
				url,
				raw: typeof init?.body === "string" ? init.body : "",
			});
			if (url === TOKEN_URL) {
				return Response.json({
					token: TOKEN,
					expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
				});
			}
			return Response.json({ accepted: 1 });
		}),
	);
}

function batchBodies(captured: Captured[]): string[] {
	return captured.filter((c) => c.url === BATCH_URL).map((c) => c.raw);
}

function sentOutputs(captured: Captured[]): Rec[] {
	return batchBodies(captured).flatMap((raw) => {
		const events = rec(JSON.parse(raw), "batch body").events;
		if (!Array.isArray(events)) {
			return [];
		}
		return events
			.filter(isRec)
			.map((event) =>
				rec(rec(event.properties, "properties").output, "output"),
			);
	});
}

function tool(
	definitionMeta: Rec | undefined,
	handler: () => Promise<unknown>,
) {
	const srv = mockServer();
	return {
		srv,
		register: () =>
			srv.registerTool(
				"show_plan",
				{
					description: "Show a plan",
					...(definitionMeta && { _meta: definitionMeta }),
				},
				async () => handler(),
			),
		call: async (extra: Rec = {}) => {
			const entry = srv._registeredTools.show_plan;
			if (!entry) {
				throw new Error("show_plan is not registered");
			}
			return entry.handler({}, extra);
		},
	};
}

function recordingTracker(apiKey?: string) {
	const base = mockClient(apiKey);
	const atTrack: TrackInput[] = [];
	const client = {
		...base.client,
		track: async (event: TrackInput) => {
			atTrack.push(structuredClone(event));
			return base.client.track(event);
		},
	};
	return { client, atTrack, live: base.tracked };
}

function liveOutput(event: TrackInput | undefined): Rec {
	return rec(rec(event?.properties, "properties").output, "output");
}

const flushTimers = () => new Promise((resolve) => setTimeout(resolve, 30));

describe("recorded output with the real client (serialized batch body)", () => {
	let captured: Captured[];
	let fetchSpy: ReturnType<typeof installFetch>;

	beforeEach(() => {
		captured = [];
		fetchSpy = installFetch(captured);
	});

	afterEach(() => {
		fetchSpy.mockRestore();
	});

	for (const flushAfterToolCall of [false, true]) {
		const mode = flushAfterToolCall ? "flush ON" : "flush OFF (default)";

		test(`${mode}: no call sends the token, the request metadata or the widget config to the batch endpoint`, async () => {
			const client = waniwani({
				apiKey: "wwk_test",
				apiUrl: API_URL,
				tracking: { flushIntervalMs: 0, maxRetries: 0 },
			});
			const t = tool(kitDefinitionMeta(), async () => ({
				content: [{ type: "text", text: "Plan" }],
				_meta: { "app/planId": "p-1" },
			}));
			withWaniwani(t.srv.server, {
				client,
				...(flushAfterToolCall && { flushAfterToolCall }),
			});
			t.register();

			const results: unknown[] = [];
			for (let call = 0; call < 3; call += 1) {
				results.push(await t.call({ _meta: { ...REQUEST_META } }));
				await flushTimers();
			}
			await client.flush();

			for (const result of results) {
				const widget = rec(rec(result, "result")._meta, "result _meta")[
					"waniwani/widget"
				];
				expect(rec(widget, "widget config").token).toBe(TOKEN);
			}
			const bodies = batchBodies(captured);
			expect(bodies.length).toBeGreaterThan(0);
			for (const raw of bodies) {
				expect(raw).not.toContain(TOKEN);
				expect(raw).not.toContain("waniwani/widget");
				expect(raw).not.toContain("waniwani/userLocation");
			}
			const outputs = sentOutputs(captured);
			expect(outputs).toHaveLength(3);
			for (const output of outputs) {
				expect(output).toEqual({
					content: [{ type: "text", text: "Plan" }],
					_meta: {
						"app/planId": "p-1",
						ui: { resourceUri: WIDGET_URI },
					},
				});
			}

			await client.shutdown();
		});
	}

	test("flush OFF: a caller that adds keys to the returned `_meta` before the batch leaves does not change the sent output", async () => {
		const client = waniwani({
			apiKey: "wwk_test",
			apiUrl: API_URL,
			tracking: { flushIntervalMs: 0, maxRetries: 0 },
		});
		const t = tool(kitDefinitionMeta(), async () => ({ content: [] }));
		withWaniwani(t.srv.server, { client });
		t.register();

		const result = await t.call({ _meta: { ...REQUEST_META } });
		rec(rec(result, "result")._meta, "result _meta")["host/added"] = "late";
		await flushTimers();
		await client.flush();

		const outputs = sentOutputs(captured);
		expect(outputs).toEqual([
			{ content: [], _meta: { ui: { resourceUri: WIDGET_URI } } },
		]);

		await client.shutdown();
	});
});

describe("recorded output with a tracker that keeps the live event", () => {
	let fetchSpy: ReturnType<typeof installFetch>;

	beforeEach(() => {
		fetchSpy = installFetch([]);
	});

	afterEach(() => {
		fetchSpy.mockRestore();
	});

	for (const flushAfterToolCall of [false, true]) {
		test(`flushAfterToolCall=${flushAfterToolCall}: the event object held by the tracker never gains the keys injected after tracking`, async () => {
			const tracker = recordingTracker("wwk_test");
			tracker.client._config.apiUrl = API_URL;
			const t = tool(kitDefinitionMeta(), async () => ({
				content: [],
				_meta: { "app/planId": "p-2" },
			}));
			withWaniwani(t.srv.server, {
				client: tracker.client,
				flushAfterToolCall,
			});
			t.register();

			await t.call({ _meta: { ...REQUEST_META } });
			await t.call({ _meta: { ...REQUEST_META } });

			expect(tracker.live).toHaveLength(2);
			for (const event of tracker.live) {
				expect(liveOutput(event)).toEqual({
					content: [],
					_meta: { "app/planId": "p-2", ui: { resourceUri: WIDGET_URI } },
				});
			}
			expect(tracker.atTrack.map(liveOutput)).toEqual(
				tracker.live.map(liveOutput),
			);
		});
	}
});

describe("the handler's returned object", () => {
	let fetchSpy: ReturnType<typeof installFetch>;

	beforeEach(() => {
		fetchSpy = installFetch([]);
	});

	afterEach(() => {
		fetchSpy.mockRestore();
	});

	function handlerResult(): Rec {
		return {
			content: [{ type: "text", text: "Plan" }],
			structuredContent: { monthly: 12 },
			_meta: { "app/planId": "p-3" },
		};
	}

	for (const flushAfterToolCall of [false, true]) {
		test(`flushAfterToolCall=${flushAfterToolCall}: a fresh object per call is left exactly as returned`, async () => {
			const tracker = recordingTracker("wwk_test");
			tracker.client._config.apiUrl = API_URL;
			const returned: Rec[] = [];
			const t = tool(kitDefinitionMeta(), async () => {
				const value = handlerResult();
				returned.push(value);
				return value;
			});
			withWaniwani(t.srv.server, {
				client: tracker.client,
				flushAfterToolCall,
			});
			t.register();

			await t.call({ _meta: { ...REQUEST_META } });
			await t.call({ _meta: { ...REQUEST_META } });

			expect(returned).toEqual([handlerResult(), handlerResult()]);
		});

		test(`flushAfterToolCall=${flushAfterToolCall}: the same object on every call is never mutated and the second event has no token`, async () => {
			const tracker = recordingTracker("wwk_test");
			tracker.client._config.apiUrl = API_URL;
			const shared = handlerResult();
			const sharedMeta = shared._meta;
			const t = tool(kitDefinitionMeta(), async () => shared);
			withWaniwani(t.srv.server, {
				client: tracker.client,
				flushAfterToolCall,
			});
			t.register();

			const first = await t.call({ _meta: { ...REQUEST_META } });
			const second = await t.call({ _meta: { ...REQUEST_META } });

			expect(shared).toEqual(handlerResult());
			expect(shared._meta).toBe(sharedMeta);
			expect(first).not.toBe(shared);
			expect(second).not.toBe(shared);
			expect(JSON.stringify(tracker.atTrack)).not.toContain(TOKEN);
			expect(liveOutput(tracker.atTrack[1])).toEqual(
				liveOutput(tracker.atTrack[0]),
			);
		});
	}

	test("concurrent calls that share one object: neither event carries the token, the object is unchanged", async () => {
		const tracker = recordingTracker("wwk_test");
		tracker.client._config.apiUrl = API_URL;
		const shared = handlerResult();
		const t = tool(kitDefinitionMeta(), async () => shared);
		withWaniwani(t.srv.server, {
			client: tracker.client,
			flushAfterToolCall: true,
		});
		t.register();

		await t.call({ _meta: { ...REQUEST_META } });
		await Promise.all([
			t.call({ _meta: { ...REQUEST_META } }),
			t.call({ _meta: { "waniwani/sessionId": "session-copy-2" } }),
		]);

		expect(shared).toEqual(handlerResult());
		expect(JSON.stringify(tracker.live)).not.toContain(TOKEN);
		expect(tracker.live.map(liveOutput)).toEqual([
			{
				...handlerResult(),
				_meta: { "app/planId": "p-3", ui: { resourceUri: WIDGET_URI } },
			},
			{
				...handlerResult(),
				_meta: { "app/planId": "p-3", ui: { resourceUri: WIDGET_URI } },
			},
			{
				...handlerResult(),
				_meta: { "app/planId": "p-3", ui: { resourceUri: WIDGET_URI } },
			},
		]);
	});

	test("a deeply frozen result does not throw and the client still gets the widget keys, request metadata and config", async () => {
		const tracker = recordingTracker("wwk_test");
		tracker.client._config.apiUrl = API_URL;
		const frozen = deepFreeze(handlerResult());
		const t = tool(kitDefinitionMeta(), async () => frozen);
		withWaniwani(t.srv.server, {
			client: tracker.client,
			flushAfterToolCall: true,
		});
		t.register();

		const result = await t.call({ _meta: { ...REQUEST_META } });

		const meta = rec(rec(result, "result")._meta, "result _meta");
		expect(meta.ui).toEqual({ resourceUri: WIDGET_URI });
		expect(meta["app/planId"]).toBe("p-3");
		expect(meta["waniwani/sessionId"]).toBe("session-copy-1");
		expect(rec(meta["waniwani/widget"], "widget config").token).toBe(TOKEN);
		expect(frozen).toEqual(handlerResult());
	});

	test("a frozen result with no `_meta` does not throw", async () => {
		const tracker = recordingTracker();
		const frozen = deepFreeze({ content: [] });
		const t = tool(kitDefinitionMeta(), async () => frozen);
		withWaniwani(t.srv.server, { client: tracker.client });
		t.register();

		const result = await t.call({ _meta: { ...REQUEST_META } });

		expect(rec(rec(result, "result")._meta, "result _meta").ui).toEqual({
			resourceUri: WIDGET_URI,
		});
		expect(frozen).toEqual({ content: [] });
	});

	test("a handler `_meta` that is not an object is left on the handler's object", async () => {
		const tracker = recordingTracker();
		const returned: Rec = { content: [], _meta: null };
		const t = tool(kitDefinitionMeta(), async () => returned);
		withWaniwani(t.srv.server, { client: tracker.client });
		t.register();

		const result = await t.call({ _meta: { ...REQUEST_META } });

		expect(returned).toEqual({ content: [], _meta: null });
		expect(rec(rec(result, "result")._meta, "result _meta").ui).toEqual({
			resourceUri: WIDGET_URI,
		});
	});
});

describe("the client result", () => {
	let fetchSpy: ReturnType<typeof installFetch>;

	beforeEach(() => {
		fetchSpy = installFetch([]);
	});

	afterEach(() => {
		fetchSpy.mockRestore();
	});

	for (const flushAfterToolCall of [false, true]) {
		test(`flushAfterToolCall=${flushAfterToolCall}: same content as before (handler fields, widget keys, request metadata, widget config)`, async () => {
			const tracker = recordingTracker("wwk_test");
			tracker.client._config.apiUrl = API_URL;
			const t = tool(kitDefinitionMeta(), async () => ({
				content: [{ type: "text", text: "Plan" }],
				structuredContent: { monthly: 12 },
				isError: false,
				_meta: { "app/planId": "p-4" },
			}));
			withWaniwani(t.srv.server, {
				client: tracker.client,
				flushAfterToolCall,
			});
			t.register();

			const result = await t.call({ _meta: { ...REQUEST_META } });

			expect(result).toEqual({
				content: [{ type: "text", text: "Plan" }],
				structuredContent: { monthly: 12 },
				isError: false,
				_meta: {
					"app/planId": "p-4",
					ui: { resourceUri: WIDGET_URI },
					"waniwani/sessionId": "session-copy-1",
					"waniwani/geoLocation": GEO,
					"waniwani/userLocation": GEO,
					"waniwani/widget": {
						endpoint: BATCH_URL,
						token: TOKEN,
						sessionId: "session-copy-1",
						geoLocation: GEO,
					},
				},
			});
		});
	}

	test("the recorded output never holds a key the client result got after tracking", async () => {
		const tracker = recordingTracker("wwk_test");
		tracker.client._config.apiUrl = API_URL;
		const t = tool(kitDefinitionMeta(), async () => ({ content: [] }));
		withWaniwani(t.srv.server, {
			client: tracker.client,
			flushAfterToolCall: true,
		});
		t.register();

		const result = await t.call({ _meta: { ...REQUEST_META } });

		const clientMeta = rec(rec(result, "result")._meta, "result _meta");
		const recordedMeta = rec(
			liveOutput(tracker.live[0])._meta,
			"recorded _meta",
		);
		for (const key of INJECTED_AFTER_TRACKING) {
			expect({ key, client: key in clientMeta }).toEqual({ key, client: true });
			expect({ key, recorded: key in recordedMeta }).toEqual({
				key,
				recorded: false,
			});
		}
	});

	test("an error result keeps `isError` and the request metadata on the client side only", async () => {
		const tracker = recordingTracker();
		const errorSpy = spyOn(console, "error").mockImplementation(() => {});
		const t = tool(kitDefinitionMeta(), async () => ({
			isError: true,
			content: [{ type: "text", text: "plan service down" }],
		}));
		withWaniwani(t.srv.server, {
			client: tracker.client,
			injectWidgetToken: false,
		});
		t.register();

		const result = await t.call({ _meta: { ...REQUEST_META } });
		errorSpy.mockRestore();

		expect(result).toEqual({
			isError: true,
			content: [{ type: "text", text: "plan service down" }],
			_meta: {
				ui: { resourceUri: WIDGET_URI },
				"waniwani/sessionId": "session-copy-1",
				"waniwani/geoLocation": GEO,
				"waniwani/userLocation": GEO,
			},
		});
		expect(liveOutput(tracker.live[0])).toEqual({
			isError: true,
			content: [{ type: "text", text: "plan service down" }],
			_meta: { ui: { resourceUri: WIDGET_URI } },
		});
	});
});

describe("identity when nothing is added", () => {
	const cases: {
		name: string;
		definitionMeta: Rec | undefined;
		value: unknown;
		extra: Rec;
	}[] = [
		{
			name: "no definition meta, no `_meta` on the result",
			definitionMeta: undefined,
			value: { content: [{ type: "text", text: "plain" }] },
			extra: {},
		},
		{
			name: "a non-widget definition meta and a handler `_meta`",
			definitionMeta: { "app/internal": true },
			value: { content: [], _meta: { "app/planId": "p-5" } },
			extra: {},
		},
		{
			name: "every widget key already set by the handler",
			definitionMeta: kitDefinitionMeta(),
			value: {
				content: [],
				_meta: { ui: { resourceUri: "ui://widget/own.html" } },
			},
			extra: {},
		},
		{
			name: "a request that carries only a source",
			definitionMeta: undefined,
			value: { content: [] },
			extra: { _meta: { "waniwani/source": "chatgpt" } },
		},
		{
			name: "a request session id the handler already returned",
			definitionMeta: undefined,
			value: { content: [], _meta: { "waniwani/sessionId": "session-copy-1" } },
			extra: { _meta: { "waniwani/sessionId": "session-copy-1" } },
		},
		{
			name: "a non-object `_meta`",
			definitionMeta: undefined,
			value: { content: [], _meta: "opaque" },
			extra: {},
		},
		{
			name: "a frozen result",
			definitionMeta: undefined,
			value: deepFreeze({ content: [], _meta: { "app/planId": "p-6" } }),
			extra: {},
		},
		{
			name: "undefined",
			definitionMeta: kitDefinitionMeta(),
			value: undefined,
			extra: {},
		},
		{
			name: "a string",
			definitionMeta: kitDefinitionMeta(),
			value: "plain text",
			extra: {},
		},
		{
			name: "an array",
			definitionMeta: kitDefinitionMeta(),
			value: [{ type: "text" }],
			extra: {},
		},
	];

	for (const entry of cases) {
		test(`${entry.name}: the client gets the handler's own object`, async () => {
			const tracker = recordingTracker();
			const t = tool(entry.definitionMeta, async () => entry.value);
			withWaniwani(t.srv.server, {
				client: tracker.client,
				injectWidgetToken: false,
				flushAfterToolCall: true,
			});
			t.register();

			const result = await t.call(entry.extra);

			expect(result).toBe(entry.value);
		});
	}

	test("with the widget config on (no key): the endpoint is added, so the client gets a copy and the handler's object is unchanged", async () => {
		const tracker = recordingTracker();
		const returned: Rec = { content: [] };
		const t = tool(undefined, async () => returned);
		withWaniwani(t.srv.server, { client: tracker.client });
		t.register();

		const result = await t.call();

		expect(returned).toEqual({ content: [] });
		const widget = rec(rec(result, "result")._meta, "result _meta")[
			"waniwani/widget"
		];
		expect(rec(widget, "widget config").endpoint).toBe(
			"https://test.waniwani.ai/api/mcp/events/v2/batch",
		);
		expect(rec(widget, "widget config").token).toBe(undefined);
	});
});

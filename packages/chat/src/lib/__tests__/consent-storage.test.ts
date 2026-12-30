// What each consent state does to browser storage, module by module. The whole
// embed is covered by `embed/__tests__/embed-consent.test.tsx`.

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { __resetConsent, setConsent } from "@waniwani/core/shared/consent";
import { __resetPageVisitorId } from "@waniwani/core/shared/visitor-id";
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { Window } from "happy-dom";

const win = new Window({ url: "https://shop.example.com/pricing" });
Object.assign(globalThis, {
	window: win,
	document: win.document,
	navigator: win.navigator,
	location: win.location,
	screen: win.screen,
	IDBKeyRange,
});

/** Counts every touch, a read of a missing key included. */
function counted(storage: Storage, touches: string[], name: string): Storage {
	return new Proxy(storage, {
		get(target, key) {
			touches.push(`${name}.${String(key)}`);
			const value = Reflect.get(target, key);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}

const local = win.localStorage as unknown as Storage;
const session = win.sessionStorage as unknown as Storage;
let touches: string[] = [];

const { getOrCreateVisitor, getOrCreateVisitorId, setVisitorId } = await import(
	"../visitor-context"
);
const { collectVisitorContext } = await import("../visitor-context");
const { agentSessionId } = await import("../tab-session");
const { loadCachedConfig, saveCachedConfig } = await import(
	"../../embed/remote-config"
);
const { listThreads, upsertThread } = await import("../thread-store");
const { isDebugEnabled } = await import("../debug");
const { setTimingMetadata, sendTiming, __resetBootTiming } = await import(
	"../timing"
);

const API = "https://app.waniwani.ai/api/mcp/chat";
const ID_KEY = "waniwani-visitor-id";
const storedId = () => JSON.parse(local.getItem(ID_KEY) ?? "null")?.id;
const storeId = (id: string, source = "generated", createdAt = Date.now()) =>
	local.setItem(ID_KEY, JSON.stringify({ id, createdAt, source }));

const thread = (visitorId: string) => ({
	threadId: "t1",
	visitorId,
	title: "Saved",
	messages: [
		{
			id: "m1",
			role: "user" as const,
			parts: [{ type: "text" as const, text: "hello" }],
		},
	],
	createdAt: new Date().toISOString(),
	updatedAt: new Date().toISOString(),
});

beforeEach(() => {
	__resetPageVisitorId();
	__resetConsent();
	local.clear();
	session.clear();
	touches = [];
	Object.assign(globalThis, {
		window: win,
		localStorage: counted(local, touches, "local"),
		sessionStorage: counted(session, touches, "session"),
		indexedDB: new IDBFactory(),
	});
	for (const name of ["localStorage", "sessionStorage"] as const) {
		Object.defineProperty(win, name, {
			configurable: true,
			value: globalThis[name],
		});
	}
});
afterEach(() => {
	__resetConsent();
	local.clear();
	session.clear();
	for (const [name, value] of [
		["localStorage", local],
		["sessionStorage", session],
	] as const) {
		Object.defineProperty(win, name, { configurable: true, value });
		Object.assign(globalThis, { [name]: value });
	}
});

describe("pending", () => {
	test("touches no storage and keeps one id for the page", async () => {
		storeId("earlier");
		setConsent("pending");
		touches.length = 0;
		const open = spyOn(indexedDB, "open");
		const remove = spyOn(indexedDB, "deleteDatabase");

		const id = getOrCreateVisitorId();
		expect((await collectVisitorContext()).visitorId).toBe(id);
		expect(id).not.toBe("earlier");
		expect(agentSessionId()).toBe(agentSessionId());
		saveCachedConfig(API, "wwp", "chan", { source: "site" });
		expect(loadCachedConfig(API, "wwp", "chan")?.source).toBe("site");
		await upsertThread(thread(id));
		expect(await listThreads(id)).toEqual([]);
		expect(isDebugEnabled()).toBe(false);

		expect(touches).toEqual([]);
		expect(open).not.toHaveBeenCalled();
		expect(remove).not.toHaveBeenCalled();
		expect(storedId()).toBe("earlier");
	});
});

describe("on grant", () => {
	test("an id the page set wins over an earlier stored one", () => {
		storeId("earlier");
		setConsent("pending");
		setVisitorId("from-analytics");
		expect(getOrCreateVisitor()).toEqual({
			id: "from-analytics",
			source: "customer",
		});
		setConsent("granted");
		expect(storedId()).toBe("from-analytics");
		expect(getOrCreateVisitor().source).toBe("customer");
	});

	for (const state of ["pending", "granted"] as const) {
		test(`an id the page set while ${state} comes back when consent follows a refusal`, () => {
			setConsent(state);
			setVisitorId("from-analytics");
			setConsent("denied");
			expect(getOrCreateVisitorId()).not.toBe("from-analytics");
			expect(local.length).toBe(0);
			setConsent("granted");
			expect(storedId()).toBe("from-analytics");
			expect(getOrCreateVisitor().source).toBe("customer");
		});
	}

	test("an earlier stored id wins over the one in memory, and keeps its date", () => {
		const createdAt = Date.now() - 1000;
		storeId("earlier", "generated", createdAt);
		setConsent("pending");
		expect(getOrCreateVisitorId()).not.toBe("earlier");
		setConsent("granted");
		expect(getOrCreateVisitorId()).toBe("earlier");
		expect(JSON.parse(local.getItem(ID_KEY) ?? "").createdAt).toBe(createdAt);
	});

	test("with nothing stored, the id in memory is stored at once", () => {
		setConsent("pending");
		const id = getOrCreateVisitorId();
		setConsent("granted");
		expect(storedId()).toBe(id);
	});

	test("the config and the agent session this page used are stored", () => {
		setConsent("pending");
		saveCachedConfig(API, "wwp", "chan", { source: "site" });
		const agent = agentSessionId();
		setConsent("granted");
		expect(session.getItem("waniwani-config")).toContain("site");
		expect(JSON.parse(session.getItem("waniwani-session") ?? "")).toEqual({
			agent,
		});
	});
});

describe("on denied", () => {
	test("deletes the four stores and the keys of older releases, and picks a new id", async () => {
		local.setItem("waniwani-memory-user-id", "old");
		local.setItem("cookie-banner", "kept");
		const id = getOrCreateVisitorId();
		const agent = agentSessionId();
		saveCachedConfig(API, "wwp", "chan", { source: "site" });
		await upsertThread(thread(id));
		expect(await listThreads(id)).toHaveLength(1);

		setConsent("denied");

		expect(local.length).toBe(1);
		expect(session.length).toBe(0);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(await indexedDB.databases()).toEqual([]);
		const next = getOrCreateVisitorId();
		expect(next).not.toBe(id);
		expect(getOrCreateVisitorId()).toBe(next);
		// The agent's flow and `track()` attribution continue on this page.
		expect(agentSessionId()).toBe(agent);
		expect(loadCachedConfig(API, "wwp", "chan")?.source).toBe("site");
		expect(local.length + session.length).toBe(1);
	});

	test("a save already in progress does not bring the conversations back", async () => {
		const saving = upsertThread(thread("v1"));
		setConsent("denied");
		await saving;
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(await indexedDB.databases()).toEqual([]);
	});

	test("repeating it deletes again but keeps the page's id", () => {
		setConsent("denied");
		const id = setVisitorId("from-analytics");
		storeId("another-tab");
		setConsent("denied");
		expect(local.getItem(ID_KEY)).toBeNull();
		expect(getOrCreateVisitorId()).toBe(id);
	});

	test("blocked storage does not break the change", () => {
		const blocked = new Proxy({} as Storage, {
			get() {
				throw new Error("SecurityError");
			},
		});
		Object.assign(globalThis, {
			localStorage: blocked,
			sessionStorage: blocked,
		});
		expect(setConsent("denied")).toBe("denied");
		expect(setConsent("granted")).toBe("granted");
	});
});

test("a held timing report does not send a deleted id after a new grant", () => {
	const realFetch = globalThis.fetch;
	const sent: string[] = [];
	globalThis.fetch = (async (url: string) => {
		sent.push(url);
		return new Response(null);
	}) as unknown as typeof fetch;
	try {
		__resetBootTiming();
		sendTiming("boot", { api: API, token: "wwp" }, {}, {});
		setConsent("denied");
		setConsent("granted");
		setTimingMetadata({ chatTimingLogs: "true" });
		expect(sent).toEqual([]);
	} finally {
		globalThis.fetch = realFetch;
		__resetBootTiming();
	}
});

test("a timing report held for the config is dropped when consent goes meanwhile", () => {
	const realFetch = globalThis.fetch;
	const sent: string[] = [];
	globalThis.fetch = (async (url: string) => {
		sent.push(url);
		return new Response(null);
	}) as unknown as typeof fetch;
	try {
		__resetBootTiming();
		const target = { api: API, token: "wwp" };
		sendTiming("boot", target, {}, {});
		setConsent("denied");
		sendTiming("boot", target, {}, {});
		setTimingMetadata({ chatTimingLogs: "true" });
		sendTiming("boot", target, {}, {});
		expect(sent).toEqual([]);
		setConsent("granted");
		sendTiming("boot", target, {}, {});
		expect(sent).toHaveLength(1);
	} finally {
		globalThis.fetch = realFetch;
		__resetBootTiming();
	}
});

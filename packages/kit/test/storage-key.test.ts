/**
 * Widget state outside ChatGPT is kept in `localStorage`. Kit 2 saves it under
 * `ww:`, and still reads what kit 1.x saved under `sb:`.
 */

import { afterEach, describe, expect, test } from "bun:test";
import { findStorageKey } from "../src/web/host.ts";

function useStorage(keys: string[]): void {
	const store = new Map(keys.map((key) => [key, "{}"]));
	(globalThis as { localStorage?: unknown }).localStorage = {
		get length() {
			return store.size;
		},
		key: (index: number) => [...store.keys()][index] ?? null,
		getItem: (key: string) => store.get(key) ?? null,
	};
}

afterEach(() => {
	delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe("widget state key", () => {
	test("finds state saved by kit 2", () => {
		useStorage(["ww:1700000000000:view-1"]);
		expect(findStorageKey("view-1")).toBe("ww:1700000000000:view-1");
	});

	test("finds state saved by kit 1.x", () => {
		useStorage(["sb:1700000000000:view-1"]);
		expect(findStorageKey("view-1")).toBe("sb:1700000000000:view-1");
	});

	test("ignores other widgets and other prefixes", () => {
		useStorage(["ww:1:view-2", "other:1:view-1"]);
		expect(findStorageKey("view-1")).toBeUndefined();
	});
});

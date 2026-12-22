/**
 * The SDK range `waniwani init` writes into a new app. It follows npm's latest
 * inside the major the starter template is tested against, which the kit's
 * manifest names in `scaffoldDependencies`, and stays clear of the peer floor's
 * older major.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compare, installable, scaffolded, scaffoldRange } from "../cli/peers.ts";

const SDK = "@waniwani/sdk";

const workspaceSdk = JSON.parse(
	readFileSync(join(import.meta.dir, "..", "..", "sdk", "package.json"), "utf-8"),
) as { version: string };

function major(version: string): number {
	return Number(/^\D*(\d+)/.exec(version)?.[1]);
}

describe("scaffoldRange", () => {
	test("starts a new app on the workspace SDK's major", () => {
		expect(major(scaffoldRange(SDK))).toBe(major(workspaceSdk.version));
	});

	test("is a range the kit's own floor accepts", () => {
		expect(compare(scaffoldRange(SDK), SDK)).toBe("ok");
	});

	test("falls back to the capped floor for a peer the field does not name", () => {
		expect(scaffoldRange("zod")).toBe(installable("zod"));
	});
});

describe("scaffolded", () => {
	const start = scaffoldRange(SDK);
	const current = major(start);

	test("follows npm's latest inside the starting major", () => {
		expect(scaffolded(SDK, `${current}.4.2`)).toBe(`^${current}.4.2`);
	});

	test("writes the starting range when the registry gave no answer", () => {
		expect(scaffolded(SDK, null)).toBe(start);
	});

	test("does not cross into the next major on the day it lands", () => {
		expect(scaffolded(SDK, `${current + 1}.0.0`)).toBe(start);
	});

	test("does not go back to the floor's older major", () => {
		expect(scaffolded(SDK, "0.25.4")).toBe(start);
	});

	test("ignores a prerelease served as latest", () => {
		expect(scaffolded(SDK, `${current}.5.0-beta.0`)).toBe(start);
	});

	test("ignores a version it cannot parse", () => {
		expect(scaffolded(SDK, "not-a-version")).toBe(start);
	});
});

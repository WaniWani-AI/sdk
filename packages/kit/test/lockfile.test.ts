/**
 * A build hands the Docker image the app's own lockfile, beside the manifest it
 * describes. The generated package.json is not that manifest, and a frozen
 * install of a lockfile against the wrong one fails.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generate } from "../cli/codegen.ts";
import { scanApp } from "../cli/scan.ts";

const MANIFEST = {
	name: "shop",
	type: "module",
	scripts: { prepare: "husky" },
	dependencies: { "@waniwani/kit": "^2.0.0", zod: "^4" },
};

describe("the lockfile in the build output", () => {
	let app: string;
	const out = (file: string) => join(app, ".waniwani", file);
	const manifest = (extra: object = {}) =>
		writeFileSync(join(app, "package.json"), JSON.stringify({ ...MANIFEST, ...extra }));

	beforeEach(() => {
		app = mkdtempSync(join(tmpdir(), "kit-lockfile-"));
		mkdirSync(join(app, "tools"));
		writeFileSync(join(app, "waniwani.config.ts"), "export default {};\n");
		manifest();
	});

	afterEach(() => {
		rmSync(app, { recursive: true, force: true });
	});

	for (const lockfile of ["bun.lock", "package-lock.json"]) {
		test(`${lockfile} is copied with the app's manifest, without its scripts`, () => {
			writeFileSync(join(app, lockfile), "locked");
			generate(scanApp(app));
			expect(readFileSync(out(`lockfile/${lockfile}`), "utf-8")).toBe("locked");
			const { scripts: _scripts, ...expected } = MANIFEST;
			expect(JSON.parse(readFileSync(out("lockfile/package.json"), "utf-8"))).toEqual(expected);
		});
	}

	test("a lockfile the app removed leaves the output", () => {
		writeFileSync(join(app, "bun.lock"), "locked");
		generate(scanApp(app));
		rmSync(join(app, "bun.lock"));
		generate(scanApp(app));
		expect(existsSync(out("lockfile/bun.lock"))).toBe(false);
		expect(existsSync(out("lockfile/package.json"))).toBe(false);
	});

	for (const [label, extra] of Object.entries({
		workspaces: { workspaces: ["packages/*"] },
		patchedDependencies: { patchedDependencies: { "zod@4.0.0": "patches/zod.patch" } },
		"a workspace: dependency": { dependencies: { shared: "workspace:*" } },
	})) {
		test(`an app with ${label} installs without its lockfile`, () => {
			manifest(extra);
			writeFileSync(join(app, "bun.lock"), "locked");
			generate(scanApp(app));
			expect(existsSync(out("lockfile"))).toBe(false);
		});
	}
});

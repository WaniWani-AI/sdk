/**
 * `build.ts` runs the build when node starts it directly: an ejected project's
 * `npm run build`, and `.waniwani/`'s, which starts it from `node_modules`.
 * A package manager that links packages (pnpm, a workspace) starts it through a
 * symlink, and that start must run the build too.
 */

import { describe, expect, test } from "bun:test";
import { mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { isEntryPoint } from "../src/build.ts";

describe("build entry point", () => {
	const dir = mkdtempSync(join(tmpdir(), "build-entry-"));
	const real = join(dir, "build.js");
	writeFileSync(real, "");
	const link = join(dir, "linked-build.js");
	symlinkSync(real, link);
	const url = pathToFileURL(real).href;

	test("started by its own path", () => {
		expect(isEntryPoint(real, url)).toBe(true);
	});

	test("started through a symlink", () => {
		expect(isEntryPoint(link, url)).toBe(true);
	});

	test("imported by another script", () => {
		expect(isEntryPoint(join(dir, "other.js"), url)).toBe(false);
		expect(isEntryPoint(undefined, url)).toBe(false);
	});
});

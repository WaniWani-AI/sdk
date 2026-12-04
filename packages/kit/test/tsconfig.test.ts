/**
 * The generated project's tsconfig maps `skybridge/web` to the same module the
 * Vite plugin aliases it to, so widget code written for 1.x that imports it
 * type-checks as it bundles, with no `skybridge` package installed.
 */

import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { generateTsconfig } from "../cli/codegen.ts";

type Tsconfig = { compilerOptions: { paths: Record<string, string[]> } };

describe("generated tsconfig", () => {
	test("a build maps skybridge/web to the kit's compatibility types", () => {
		const root = mkdtempSync(join(tmpdir(), "tsconfig-build-"));
		const { compilerOptions } = generateTsconfig("build", root) as Tsconfig;
		const [target] = compilerOptions.paths["skybridge/web"] ?? [];
		expect(target).toBeDefined();
		const file = resolve(root, target as string);
		expect(file.endsWith(join("dist", "web", "skybridge.d.ts"))).toBe(true);
		expect(existsSync(file)).toBe(true);
	});

	test("an ejected project maps it to the vendored runtime", () => {
		const root = mkdtempSync(join(tmpdir(), "tsconfig-eject-"));
		const { compilerOptions } = generateTsconfig("eject", root) as Tsconfig;
		expect(compilerOptions.paths["skybridge/web"]).toEqual(["./src/_runtime/web/skybridge.ts"]);
	});

	test("the project's own paths stay", () => {
		const { compilerOptions } = generateTsconfig("build", tmpdir()) as Tsconfig;
		expect(compilerOptions.paths["@/*"]).toEqual(["./src/*"]);
	});
});

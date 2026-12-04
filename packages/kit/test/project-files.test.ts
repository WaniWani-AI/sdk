/**
 * The project files every generated and ejected project gets. An ejected
 * project runs without the CLI, so what the CLI does for it at start (load the
 * app's `.env`) and at build (emit the deploy output) has to be in the files.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BUILD_SCRIPTS } from "../cli/codegen.ts";

const PROJECT = join(import.meta.dir, "..", "templates", "project");

describe("project files", () => {
	test("the project server loads .env before the app", () => {
		const source = readFileSync(join(PROJECT, "src", "server.ts"), "utf-8");
		const firstImport = source.split("\n").find((line) => line.startsWith("import "));
		expect(firstImport).toBe('import "dotenv/config";');
	});

	test("the .waniwani build script runs the kit build", () => {
		expect(BUILD_SCRIPTS.build).toContain("@waniwani/kit/dist/build.js");
	});
});

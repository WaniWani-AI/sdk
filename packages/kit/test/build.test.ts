/**
 * Whether a project has widgets to bundle. The answer decides if the build runs
 * `vite build`, so it has to match the views the Vite plugin bundles:
 * `src/views/<name>.tsx` and `src/views/<name>/index.tsx`.
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hasViews } from "../src/build.ts";
import { discoverViews } from "../src/vite.ts";

function project(files: string[]): string {
	const root = mkdtempSync(join(tmpdir(), "has-views-"));
	for (const file of files) {
		const path = join(root, file);
		mkdirSync(join(path, ".."), { recursive: true });
		writeFileSync(path, "export {};\n");
	}
	return root;
}

describe("hasViews", () => {
	test("a flat view counts", () => {
		expect(hasViews(project(["src/views/quote.tsx"]))).toBe(true);
	});

	test("a folder view counts", () => {
		expect(hasViews(project(["src/views/quote/index.tsx"]))).toBe(true);
	});

	test("a lone index.tsx does not count", () => {
		expect(hasViews(project(["src/views/index.tsx"]))).toBe(false);
	});

	test("no views folder", () => {
		expect(hasViews(project(["src/server.ts"]))).toBe(false);
	});

	test("agrees with the Vite plugin's scan", () => {
		const cases = [
			["src/views/quote.tsx"],
			["src/views/quote/index.tsx"],
			["src/views/quote/index.jsx"],
			["src/views/index.tsx"],
			["src/views/quote/ui.tsx"],
			["src/views/readme.md"],
			["src/server.ts"],
		];
		for (const files of cases) {
			const root = project(files);
			expect(hasViews(root)).toBe(discoverViews(join(root, "src", "views")).size > 0);
		}
	});
});

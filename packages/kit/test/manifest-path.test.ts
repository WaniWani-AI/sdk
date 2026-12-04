/**
 * Where the production server reads its widget manifest. It sits beside the
 * compiled server (`dist/assets/.vite/manifest.json`), so a process manager
 * that starts `dist/server.js` from another folder still finds the widgets.
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { manifestPath } from "../src/runtime/app-server.ts";

function build(): string {
	const root = mkdtempSync(join(tmpdir(), "manifest-path-"));
	mkdirSync(join(root, "dist", "assets", ".vite"), { recursive: true });
	writeFileSync(join(root, "dist", "server.js"), "");
	writeFileSync(join(root, "dist", "assets", ".vite", "manifest.json"), "{}");
	return root;
}

describe("manifestPath", () => {
	test("entry next to its build", () => {
		const root = build();
		expect(manifestPath(join(root, "dist", "server.js"), "/")).toBe(
			join(root, "dist", "assets", ".vite", "manifest.json"),
		);
	});

	test("falls back to the working directory", () => {
		const root = build();
		const elsewhere = mkdtempSync(join(tmpdir(), "manifest-entry-"));
		expect(manifestPath(join(elsewhere, "server.js"), root)).toBe(
			join(root, "dist", "assets", ".vite", "manifest.json"),
		);
		expect(manifestPath(undefined, root)).toBe(
			join(root, "dist", "assets", ".vite", "manifest.json"),
		);
	});
});

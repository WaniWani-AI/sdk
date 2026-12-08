/**
 * Where the production server reads its widget manifest. It sits beside the
 * compiled server (`dist/assets/.vite/manifest.json`), so a process manager
 * that starts `dist/server.js` from another folder still finds the widgets.
 */

import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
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

	test("the server file's own folder wins over the entry script", () => {
		const root = build();
		// A process manager starts its own script, so argv[1] names something else.
		const manager = mkdtempSync(join(tmpdir(), "manifest-manager-"));
		expect(manifestPath(join(manager, "container.js"), "/", join(root, "dist"))).toBe(
			join(root, "dist", "assets", ".vite", "manifest.json"),
		);
	});

	test("an entry started through a symlink is followed to its folder", () => {
		const root = build();
		const links = mkdtempSync(join(tmpdir(), "manifest-link-"));
		symlinkSync(join(root, "dist", "server.js"), join(links, "server.js"));
		expect(manifestPath(join(links, "server.js"), "/")).toEndWith(
			join("dist", "assets", ".vite", "manifest.json"),
		);
		expect(manifestPath(join(links, "server.js"), "/")).not.toStartWith("/dist");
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

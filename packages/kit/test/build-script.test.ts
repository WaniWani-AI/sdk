/**
 * `.waniwani/`'s own `npm run build`. A generated project usually has no install
 * of its own: its packages resolve from the app's `node_modules` one folder up,
 * or from a workspace root. The script has to find the kit's build the way
 * node finds a package, not at a fixed path under `.waniwani/`.
 */

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BUILD_SCRIPTS } from "../cli/codegen.ts";

const KIT = join(import.meta.dir, "..");

describe(".waniwani build script", () => {
	test("finds the kit installed in the app folder above it", () => {
		// app/node_modules/@waniwani/kit and app/.waniwani with no node_modules.
		const app = mkdtempSync(join(tmpdir(), "waniwani-inplace-"));
		mkdirSync(join(app, "node_modules", "@waniwani"), { recursive: true });
		symlinkSync(KIT, join(app, "node_modules", "@waniwani", "kit"));
		const project = join(app, ".waniwani");
		mkdirSync(project);

		const result = spawnSync("sh", ["-c", BUILD_SCRIPTS.build as string], {
			cwd: project,
			encoding: "utf-8",
		});
		const output = `${result.stdout}${result.stderr}`;

		// The project is empty, so the build stops at its first step: what
		// matters is that the kit's build ran at all.
		expect(output).not.toContain("Cannot find module");
		expect(output).toContain("Compiling server");
	});
});

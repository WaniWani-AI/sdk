/**
 * The widget runtime against its recorded behaviour: every message a widget
 * sends its host, every value each hook returns, and what reaches
 * `localStorage`, in a plain MCP Apps host and in ChatGPT with `window.openai`.
 *
 * `fixtures/web-*.json` were recorded from the kit 1.x widget runtime, and the
 * runtime has to match them exactly.
 */

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HARNESS = join(import.meta.dir, "web-parity.tsx");

function record(mode: string): Record<string, unknown> {
	const out = join(mkdtempSync(join(tmpdir(), "web-parity-")), `${mode}.json`);
	const result = spawnSync("bun", [HARNESS, "record", mode, out], { encoding: "utf-8" });
	if (result.status !== 0) throw new Error(result.stderr || result.stdout);
	return JSON.parse(readFileSync(out, "utf-8"));
}

describe("widget runtime", () => {
	for (const mode of ["mcp-apps", "openai"]) {
		test(`matches the recording in a ${mode} host`, () => {
			const expected = JSON.parse(
				readFileSync(join(import.meta.dir, "fixtures", `web-${mode}.json`), "utf-8"),
			);
			expect(record(mode)).toEqual(expected);
		}, 60_000);
	}
});

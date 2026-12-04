/**
 * What the CLI does with ports and with the options it no longer has. A port
 * comes from the platform link, then `PORT`, then the first free one from 3000,
 * as in 1.x. An option that changed what a build produces and is gone is
 * refused with a message, never silently read as something else.
 */

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { requestedPort } from "../cli/ports.ts";

const CLI = join(import.meta.dir, "..", "cli", "index.ts");
const ONEY = join(import.meta.dir, "..", "examples", "oney");

function cli(args: string[], env: Record<string, string> = {}) {
	const result = spawnSync("bun", [CLI, ...args], {
		encoding: "utf-8",
		env: { ...process.env, WANIWANI_TEMPLATE: "", ...env },
		stdio: ["ignore", "pipe", "pipe"],
	});
	return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

describe("requestedPort", () => {
	test("the platform link wins", () => {
		expect(requestedPort(4000, { PORT: "5000" })).toEqual({ port: 4000 });
	});

	test("PORT when there is no link", () => {
		expect(requestedPort(undefined, { PORT: "5000" })).toEqual({ port: 5000 });
	});

	test("nothing asked: the caller looks for a free port", () => {
		expect(requestedPort(undefined, {})).toEqual({});
	});

	test("a PORT that is not a port is ignored with a warning", () => {
		expect(requestedPort(undefined, { PORT: "abc" })).toEqual({
			warning: 'Invalid PORT="abc", ignoring and using default',
		});
	});
});

describe("removed options", () => {
	test("--template is refused", () => {
		const { status, output } = cli(["check", "--template", "github:x/y", ONEY]);
		expect(status).toBe(1);
		expect(output).toContain("--template is gone: the project files ship inside @waniwani/kit");
	});

	test("WANIWANI_TEMPLATE is refused", () => {
		const { status, output } = cli(["check", ONEY], { WANIWANI_TEMPLATE: "github:x/y" });
		expect(status).toBe(1);
		expect(output).toContain(
			"WANIWANI_TEMPLATE is gone: the project files ship inside @waniwani/kit",
		);
	});

	test("--host takes only the hosts the kit generates for", () => {
		const out = join(mkdtempSync(join(tmpdir(), "init-host-")), "t");
		const { status, output } = cli([
			"init",
			out,
			"--name",
			"t",
			"--host",
			"nowhere",
			"--yes",
			"--no-install",
		]);
		expect(status).toBe(1);
		expect(output).toContain("--host must be vercel, container or none");
		expect(existsSync(join(out, "package.json"))).toBe(false);
	});
});

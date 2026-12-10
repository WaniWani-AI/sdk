/**
 * `waniwani dev` regenerates `.waniwani/` on every save in the app folder.
 * `tsx watch` restarts the server for any file it imports that is written, even
 * with the same contents, and Vite reloads the page for a rewritten view entry.
 * A restart drops Vite's hot-reload socket and the widget frame reloads itself,
 * which in a host that writes the widget document leaves it blank. So a
 * regeneration writes only what changed.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
	cpSync,
	existsSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { generate } from "../cli/codegen.ts";
import { scanApp } from "../cli/scan.ts";

const ONEY = join(import.meta.dir, "..", "examples", "oney");

function* files(dir: string): Generator<string> {
	for (const entry of new Bun.Glob("**/*").scanSync({ cwd: dir, dot: true })) {
		yield entry;
	}
}

function mtimes(dir: string): Map<string, number> {
	const result = new Map<string, number>();
	for (const file of files(dir)) {
		if (file.startsWith("node_modules/")) continue;
		result.set(file, statSync(join(dir, file)).mtimeMs);
	}
	return result;
}

describe("regenerating the build output", () => {
	let work: string;
	let app: string;
	let out: string;

	beforeAll(() => {
		work = mkdtempSync(join(tmpdir(), "kit-regenerate-"));
		app = join(work, "app");
		out = join(work, "out");
		cpSync(ONEY, app, {
			recursive: true,
			filter: (source) => {
				const rel = relative(ONEY, source);
				return !rel.startsWith(".waniwani") && !rel.startsWith("node_modules");
			},
		});
		generate(scanApp(app), { outDir: out });
	});

	afterAll(() => {
		rmSync(work, { recursive: true, force: true });
	});

	test("with no change, writes nothing", async () => {
		const before = mtimes(out);
		await Bun.sleep(20);
		generate(scanApp(app), { outDir: out });
		const changed = [...mtimes(out)].filter(([file, time]) => before.get(file) !== time);
		expect(changed.map(([file]) => file)).toEqual([]);
	});

	test("a widget edit rewrites that file only", async () => {
		const ui = join(app, "widgets", "select-plan", "ui.tsx");
		const before = mtimes(out);
		await Bun.sleep(20);
		writeFileSync(ui, `${readFileSync(ui, "utf-8")}\n// edited\n`);
		generate(scanApp(app), { outDir: out });
		const changed = [...mtimes(out)].filter(([file, time]) => before.get(file) !== time);
		expect(changed.map(([file]) => file)).toEqual(["src/app/widgets/select-plan/ui.tsx"]);
		expect(readFileSync(join(out, "src/app/widgets/select-plan/ui.tsx"), "utf-8")).toEndWith(
			"// edited\n",
		);
	});

	test("a file removed from the app leaves the output", () => {
		const extra = join(app, "lib", "extra.ts");
		writeFileSync(extra, "export const extra = 1;\n");
		generate(scanApp(app), { outDir: out });
		expect(existsSync(join(out, "src/app/lib/extra.ts"))).toBe(true);
		rmSync(extra);
		generate(scanApp(app), { outDir: out });
		expect(existsSync(join(out, "src/app/lib/extra.ts"))).toBe(false);
	});
});

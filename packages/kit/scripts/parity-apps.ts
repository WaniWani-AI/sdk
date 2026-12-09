#!/usr/bin/env bun
/**
 * Serve each built app and record it with `parity.ts`.
 *
 *   bun packages/kit/scripts/parity-apps.ts <out-dir> <app-dir> [<app-dir> ...]
 *
 * Each app is started with `waniwani start` from the workspace kit, recorded,
 * and stopped. An app with a `scripts/parity/<name>.calls.json` next to this
 * script gets those calls as well. The example app is also recorded under its
 * `lite` surface.
 */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const CLI = join(HERE, "../dist/cli/index.js");
const [outDir, ...apps] = process.argv.slice(2);
if (!outDir || apps.length === 0) throw new Error("usage: parity-apps.ts <out-dir> <app-dir>...");
mkdirSync(outDir, { recursive: true });

async function waitFor(url: string): Promise<void> {
	for (let attempt = 0; attempt < 60; attempt++) {
		try {
			await fetch(url, { method: "POST" });
			return;
		} catch {
			await new Promise((done) => setTimeout(done, 500));
		}
	}
	throw new Error(`${url} never answered`);
}

async function record(app: string, label: string, env: Record<string, string>, port: number) {
	const log = openSync(join(outDir as string, `${label}.log`), "w");
	const child = spawn("node", [CLI, "start", app], {
		env: {
			...process.env,
			PORT: String(port),
			FLOW_STORE: "memory",
			OPENAI_APPS_CHALLENGE_TOKEN: "tok",
			// Offline on purpose: a key so flows compile against the hosted store,
			// and an API URL nothing listens on, so no event or state reaches the
			// platform. The apps' own .env files are not copied into the run.
			WANIWANI_API_KEY: "wwk_parity_offline",
			WANIWANI_API_URL: "http://127.0.0.1:9",
			...env,
		},
		stdio: ["ignore", log, log],
		detached: true,
	});
	try {
		await waitFor(`http://localhost:${port}/mcp`);
		const calls = join(HERE, "parity", `${label}.calls.json`);
		const args = [
			join(HERE, "parity.ts"),
			"record",
			`http://localhost:${port}`,
			join(outDir as string, `${label}.json`),
		];
		if (existsSync(calls)) args.push(calls);
		await new Promise<void>((done, fail) => {
			const recorder = spawn("bun", args, { stdio: "inherit" });
			recorder.on("exit", (code) => (code === 0 ? done() : fail(new Error(`record ${label}`))));
		});
	} finally {
		try {
			if (child.pid) process.kill(-child.pid, "SIGTERM");
		} catch {
			// Already gone.
		}
		await new Promise((done) => setTimeout(done, 1000));
	}
}

let port = 4300;
for (const app of apps.map((dir) => resolve(dir))) {
	const name = basename(app);
	await record(app, name, {}, port++);
	if (name === "oney") await record(app, "oney-lite", { WANIWANI_SURFACE: "lite" }, port++);
}

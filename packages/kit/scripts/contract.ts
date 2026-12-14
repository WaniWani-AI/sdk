#!/usr/bin/env bun
/**
 * The kit's end-to-end contract: build a real app, serve it, call every tool,
 * then eject it and build again with no Waniwani tooling in the tree. What it
 * asserts is what a customer would otherwise discover.
 *
 *   bun run contract
 *   bun run contract --app packages/kit/examples/oney --skip-eject
 *
 * `--skip-eject` drops the last step, which is the slow one (a real `npm
 * install` into a fresh directory). For local iteration, not for CI.
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
// The CLI's own colours. Reused rather than rebuilt so an ESC byte is written
// in exactly one place in this repo (see the note in packages/kit/cli/log.ts).
// The source, not `dist/`: the first step below is what builds `dist/`, and an
// import is evaluated long before it runs.
import { bold, dim, green, red } from "../cli/log.js";
import { createClient } from "./mcp.js";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const KIT_DIR = join(REPO_ROOT, "packages/kit");
const CLI_DIR = join(REPO_ROOT, "packages/cli");
/** The workspace SDK, which the kit compiles against through its built types. */
const SDK_DIR = join(REPO_ROOT, "packages/sdk");
/** The compiled bin, which step one produces. */
const CLI = join(KIT_DIR, "dist/cli/index.js");

/**
 * Utilities that prove the project's Tailwind setup reached the app's source.
 *
 * A project that keeps `src/index.css` but drops the Tailwind plugin from
 * `vite.config.ts` builds green and serves every widget unstyled: nothing
 * errors, the utility classes resolve to nothing. The generator cannot see that
 * from the filesystem, so the assertion is on the emitted CSS. `text-ink` is a
 * `@theme` token and the example's `ui.tsx` is the only place it appears, so
 * finding it proves both the style entry and the scan. `.dark` proves the
 * variant compiles against the class rather than `prefers-color-scheme`.
 */
const CSS_MARKERS = ["text-ink", "inset-ring", ".dark"];

/**
 * The value the example's `/.well-known/` endpoint is asked to echo.
 *
 * A root path is the one thing the generated project cannot mount by accident:
 * it takes the scanner reading `well-known/`, the generator emitting an import
 * for it, and the runtime mounting the path with its dot restored. Any of the
 * three failing is a 404, and a 404 at a verification path is what silently
 * un-verifies a deployed app. Nothing else in this repo executes that chain, so
 * the assertion lives here, against a served build.
 */
const CHALLENGE_TOKEN = "contract-challenge-token";
const CHALLENGE_PATH = "/.well-known/openai-apps-challenge";

/** The example's surface: what must vanish, what must stay, and a line only its overview has. */
const SURFACE = {
	name: "lite",
	hidden: ["check-eligibility"],
	kept: ["select-plan", "split_payment"],
	overviewMarker: "Start the split_payment flow",
};

// ------------------------------------------------------------------ arguments

const argv = process.argv.slice(2);
const flags: Record<string, string | boolean | undefined> = {};
for (let i = 0; i < argv.length; i++) {
	const [name, inline] = (argv[i] as string).slice(2).split("=") as [string, string | undefined];
	const takesValue = ["app", "port"].includes(name);
	flags[name] = takesValue ? (inline ?? argv[++i]) : true;
}

const app = resolve(REPO_ROOT, (flags.app as string | undefined) ?? "packages/kit/examples/oney");
const port = Number(flags.port ?? 4000);

// -------------------------------------------------------------------- harness

let step = 0;

function heading(title: string): void {
	step += 1;
	console.log(`\n${bold(`${step}. ${title}`)}`);
}

/** Exit with the reason, so CI shows a sentence rather than a stack. */
function fail(reason: string, detail?: string): never {
	console.error(`\n${red(`✗ ${reason}`)}`);
	if (detail) console.error(detail);
	process.exit(1);
}

/**
 * `tolerate` returns the exit code instead of exiting, for a step whose failure
 * is the input to a second attempt rather than the end of the run.
 */
function run(
	command: string,
	args: string[],
	{
		cwd = REPO_ROOT,
		reason,
		tolerate = false,
	}: { cwd?: string; reason?: string; tolerate?: boolean } = {},
): number {
	console.log(dim(`$ ${command} ${args.join(" ")}`));
	const result = spawnSync(command, args, { cwd, stdio: "inherit" });
	if (result.error) fail(`could not run ${command}: ${result.error.message}`);
	if (result.status !== 0 && !tolerate) {
		fail(reason ?? `${command} ${args[0]} exited ${result.status}`);
	}
	return result.status ?? 1;
}

/**
 * Point the ejected tree at the workspace SDK when npm does not have its version.
 *
 * The Version Packages pull request raises the example's SDK range to the
 * version it is about to publish, and so does `main` between that merge and the
 * publish. In that window the range names a version npm does not have, and the
 * install below fails on something no customer can hit. A tarball of the
 * workspace SDK, built in step one, is the version the range asks for, so the
 * tree installs what is about to ship. Any other time npm has the version and
 * the manifest stays as eject wrote it.
 */
function installWorkspaceSdkIfUnpublished(ejected: string): void {
	const manifestPath = join(ejected, "package.json");
	const manifest = JSON.parse(readFileSync(manifestPath, "utf-8"));
	if (!manifest.dependencies?.["@waniwani/sdk"]) return;

	const { name, version } = JSON.parse(readFileSync(join(SDK_DIR, "package.json"), "utf-8"));
	const lookup = spawnSync("npm", ["view", `${name}@${version}`, "version"], { encoding: "utf-8" });
	if (lookup.status === 0 && lookup.stdout.trim() === version) return;

	console.log(dim(`\n${name}@${version} is not on npm; installing the workspace SDK instead`));
	const packDir = mkdtempSync(join(tmpdir(), "waniwani-sdk-pack-"));
	run("npm", ["pack", "--pack-destination", packDir], {
		cwd: SDK_DIR,
		reason: "the workspace SDK does not pack",
	});
	const tarball = readdirSync(packDir).find((file) => file.endsWith(".tgz"));
	if (!tarball) fail(`npm pack wrote no tarball to ${packDir}`);
	manifest.dependencies["@waniwani/sdk"] = `file:${join(packDir, tarball)}`;
	writeFileSync(manifestPath, `${JSON.stringify(manifest, null, "\t")}\n`);
}

/**
 * Install the ejected tree, and distinguish the two ways that fails.
 *
 * Ejecting hands someone an ordinary npm project, so `npm install` failing there
 * is a customer-facing break either way. Which break it is decides who fixes it,
 * and the two look identical in an npm log: a dependency that cannot resolve at
 * all is the generated manifest's problem, while a peer range one of our own
 * published packages has left behind resolves fine once npm stops enforcing it.
 * Retrying with `--legacy-peer-deps` separates them, and the run still fails —
 * what changes is that the message names who fixes it.
 *
 * It says nothing about whether the tree then builds. That is the next step's
 * question, and a `--legacy-peer-deps` install reaching it proves only that npm
 * was willing to lay the tree down.
 */
function installEjected(cwd: string): void {
	if (run("npm", ["install"], { cwd, tolerate: true }) === 0) return;

	console.log(dim("\nnpm refused; retrying with --legacy-peer-deps to see which failure this is"));
	if (run("npm", ["install", "--legacy-peer-deps"], { cwd, tolerate: true }) !== 0) {
		fail(
			"the ejected tree declares something npm cannot resolve",
			"not a peer conflict: a dependency in the generated package.json does not exist at the version it asks for",
		);
	}

	fail(
		"the ejected tree installs only with --legacy-peer-deps",
		"a peer range in one of the published packages is behind what the project now depends on, so " +
			"ejecting resolves under bun and is refused by npm. The fix is a release of the package holding " +
			"the stale range, not a change here. The npm log above names both sides of the conflict.",
	);
}

/** Poll the MCP endpoint until it answers `initialize`, or give up. */
async function waitForServer(url: string, attempts = 60): Promise<boolean> {
	for (let attempt = 1; attempt <= attempts; attempt++) {
		try {
			const response = await fetch(url, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Accept: "application/json, text/event-stream",
				},
				body: JSON.stringify({
					jsonrpc: "2.0",
					id: 1,
					method: "initialize",
					params: {
						protocolVersion: "2025-06-18",
						capabilities: {},
						clientInfo: { name: "contract", version: "1" },
					},
				}),
			});
			if (response.ok) return true;
		} catch {
			// Not up yet. The server is starting in a child process.
		}
		await new Promise((done) => setTimeout(done, 1000));
	}
	return false;
}

// ---------------------------------------------------------------------- steps

/** The generated project's `engines` floor, and the Node this script spawns must meet it. */
const MINIMUM_NODE = 24;

/**
 * The `node` on PATH, which is the one every step below spawns. Not
 * `process.versions.node`: this script runs under bun, which reports the Node
 * version it emulates rather than the binary it would exec.
 */
const nodeVersion = spawnSync("node", ["--version"], { encoding: "utf-8" })
	.stdout?.trim()
	.replace(/^v/, "");
if (!nodeVersion) {
	fail("no `node` on PATH", "every step below shells out to it");
}
if (Number(nodeVersion.split(".")[0]) < MINIMUM_NODE) {
	fail(
		`this needs Node ${MINIMUM_NODE} or newer, and \`node\` on PATH is ${nodeVersion}`,
		"the generated project declares the same floor in its engines field",
	);
}

console.log(`node      ${nodeVersion}`);
console.log(`app       ${app}`);

// `dist/` is gitignored, so a fresh checkout has none, and nothing in `bun
// install` builds a workspace package. Without this the app's every import of
// `@waniwani/kit` resolves to a file that is not there.
// `npm`, though this repo installs with bun: the script it runs is two plain
// `tsc` invocations, so the two are equivalent here, and npm ships with node.
// One less thing that has to be on PATH for the contract to be runnable.
//
// It is also what produces `CLI`. Every step below shells out to the compiled
// bin rather than the TypeScript behind it, which is deliberate: the thing a
// customer installs is the compiled tree, so that is the thing this asserts on.
// The kit resolves `@waniwani/sdk` and `@waniwani/cli` to the workspace
// packages, whose types are their `dist/`, so both build first. A fresh checkout
// has no `dist/` at all.
heading("Build the SDK, the CLI and the kit");
run("bun", ["run", "build"], { cwd: SDK_DIR, reason: "the SDK does not build" });
run("bun", ["run", "build"], { cwd: CLI_DIR, reason: "the CLI does not build" });
run("npm", ["run", "build"], { cwd: KIT_DIR, reason: "the kit does not compile" });

heading("Generate and build the example app");
run("node", [CLI, "build", app], { reason: "the app does not build" });

heading("Check the app's Tailwind utilities reached the bundle");
const assetsDir = join(app, ".waniwani/dist/assets/assets");
if (!existsSync(assetsDir)) {
	fail(`no bundled assets at ${assetsDir}`, "the build's output layout moved");
}
const stylesheet = readdirSync(assetsDir).find((file) => /^style-.*\.css$/.test(file));
if (!stylesheet) {
	fail(`no style-*.css in ${assetsDir}`, "the project's style entry did not reach the build");
}
const css = readFileSync(join(assetsDir, stylesheet), "utf-8");
const missing = CSS_MARKERS.filter((marker) => !css.includes(marker));
if (missing.length > 0) {
	fail(
		`${missing.join(", ")} missing from ${stylesheet}`,
		"the project's Tailwind setup is not reaching the app's source: widgets would build green and serve unstyled",
	);
}
console.log(`  ✓ ${CSS_MARKERS.join(", ")} in ${stylesheet}`);

const url = `http://localhost:${port}/mcp`;

type Served = {
	/** SIGTERM to the process group. */
	stop: () => void;
	/** Resolves once the port is free again. */
	stopped: Promise<void>;
};

/** The listener is a descendant of the CLI, so the parent's exit does not mean the port is free. */
async function waitForPortFree(url: string, attempts = 30): Promise<void> {
	for (let attempt = 1; attempt <= attempts; attempt++) {
		try {
			await fetch(url, { method: "HEAD" });
		} catch {
			return;
		}
		await new Promise((done) => setTimeout(done, 500));
	}
	fail(`the previous server still answers at ${url}`, "its process group did not release the port");
}

/**
 * Start the built app with `extra` in its env and wait for `initialize`. Its own
 * process group, so the server goes down with the CLI.
 */
async function serve(extra: Record<string, string>): Promise<Served> {
	const child = spawn("node", [CLI, "start", app], {
		cwd: REPO_ROOT,
		env: { ...process.env, PORT: String(port), ...extra },
		stdio: "inherit",
		detached: true,
	});

	let exited: number | null = null;
	const stopped = new Promise<void>((done) => {
		child.on("exit", (code) => {
			exited = code ?? 1;
			done();
		});
	}).then(() => waitForPortFree(url));

	const stop = () => {
		if (exited !== null || child.pid === undefined) return;
		try {
			process.kill(-child.pid, "SIGTERM");
		} catch {
			// Already gone.
		}
	};
	process.on("exit", stop);

	if (!(await waitForServer(url))) {
		stop();
		fail(
			`the server never answered at ${url}`,
			exited === null ? "it is still running but not serving" : `it exited ${exited}`,
		);
	}
	return { stop, stopped };
}

/**
 * The served `/docs` page, the tool names it documents, and what it says about
 * sign-in. Each entry prints its name in a `<code>` element of its own, so a
 * name that only appears inside some description is not counted.
 */
async function readDocs() {
	const response = await fetch(`http://localhost:${port}/docs`);
	const body = await response.text();
	const type = response.headers.get("content-type") ?? "no content type";
	const names = new Set(
		[...body.matchAll(/<p class="meta"><code>([^<]+)<\/code>/g)].map((m) => m[1]),
	);
	const signIn = body.match(/<strong>Sign-in:<\/strong> (\w+)/)?.[1];
	return {
		ok: response.ok && type.startsWith("text/html"),
		status: response.status,
		type,
		names,
		signIn,
		// A flow's input is protocol the assistant fills in, and its card omits it.
		flowInputShown: body.includes("stateUpdates"),
	};
}

heading("Serve it and call every tool");
let served = await serve({ OPENAI_APPS_CHALLENGE_TOKEN: CHALLENGE_TOKEN });

run("bun", [join(KIT_DIR, "scripts/probe.ts"), url], {
	reason: "the served app does not answer the MCP calls a client makes",
});

heading("Ask it for a path at the root of the domain");
const challenge = await fetch(`http://localhost:${port}${CHALLENGE_PATH}`);
const challengeBody = await challenge.text();
if (!challenge.ok || challengeBody !== CHALLENGE_TOKEN) {
	served.stop();
	fail(
		`${CHALLENGE_PATH} answered ${challenge.status} ${JSON.stringify(challengeBody)}`,
		`expected 200 and ${JSON.stringify(CHALLENGE_TOKEN)}: the app's well-known/ folder is not reaching the served build`,
	);
}
console.log(`  ✓ ${CHALLENGE_PATH} echoes the token from the environment`);

heading("Ask it for its documentation page");
const everything = [...SURFACE.hidden, ...SURFACE.kept];
const docs = await readDocs();
const undocumented = everything.filter((name) => !docs.names.has(name));
if (!docs.ok || undocumented.length > 0) {
	served.stop();
	fail(
		`/docs answered ${docs.status} ${docs.type}`,
		undocumented.length > 0
			? `expected an HTML page naming ${everything.join(", ")}; missing: ${undocumented.join(", ")}`
			: "expected 200 and text/html: the runtime's /docs page is not reaching the served build",
	);
}
console.log(`  ✓ /docs lists ${everything.join(", ")}`);

heading("Ask it for its favicon");
const favicon = await fetch(`http://localhost:${port}/favicon.ico`);
const faviconType = favicon.headers.get("content-type") ?? "no content type";
const faviconBody = await favicon.text();
if (!favicon.ok || !faviconType.startsWith("image/svg+xml") || !faviconBody.includes("<svg")) {
	served.stop();
	fail(
		`/favicon.ico answered ${favicon.status} ${faviconType}`,
		"expected a redirect to /favicon.svg and the SVG from the app's config: `favicon` is not reaching the served build",
	);
}
console.log("  ✓ /favicon.ico redirects to the app's SVG");

heading("Connect to it the way a browser does");
const preflight = await fetch(url, {
	method: "OPTIONS",
	headers: {
		Origin: "https://host.example",
		"Access-Control-Request-Method": "POST",
		"Access-Control-Request-Headers": "content-type",
	},
});
if (!preflight.ok || !preflight.headers.get("access-control-allow-origin")) {
	served.stop();
	fail(
		`the /mcp preflight answered ${preflight.status}`,
		"expected a 2xx with Access-Control-Allow-Origin: the runtime's CORS mount is not ahead of the /mcp handler",
	);
}
console.log("  ✓ /mcp answers a preflight from another origin");

heading("Read a widget's HTML");
const viewClient = createClient(url);
const views = (await viewClient.rpc("resources/list", {})).resources as Array<{ uri: string }>;
const view = views.find((resource) => resource.uri.startsWith("ui://"));
if (!view) {
	served.stop();
	fail("resources/list names no view", "expected one ui:// resource per widget");
}
const viewHtml = (
	(await viewClient.rpc("resources/read", { uri: view.uri })).contents as Array<{ text?: string }>
)[0]?.text;
if (!viewHtml || !/^<!doctype html>/i.test(viewHtml)) {
	served.stop();
	fail(
		`${view.uri} does not start with a doctype`,
		"expected <!doctype html> first: a fragment renders in quirks mode in a host that writes it into its iframe",
	);
}
console.log(`  ✓ ${view.uri} starts with a doctype`);

// The kit serves without OAuth, so the page says so.
if (docs.signIn !== "none" || docs.flowInputShown) {
	served.stop();
	fail(
		"/docs describes the server wrongly",
		[
			docs.signIn !== "none" ? `sign-in reads ${docs.signIn ?? "nothing"}, expected none` : "",
			docs.flowInputShown ? "a flow card lists its stateUpdates parameters" : "",
		]
			.filter(Boolean)
			.join("\n"),
	);
}
console.log(`  ✓ /docs says no sign-in is needed and lists no flow parameters`);

served.stop();
await served.stopped;

// Same build, only the environment differs: that is the case surfaces exist for.
heading(`Serve the same build under the "${SURFACE.name}" surface`);
served = await serve({ WANIWANI_SURFACE: SURFACE.name });

const client = createClient(url);
const init = await client.initialize("contract");
const instructions: string = init.instructions ?? "";
if (!instructions.includes(SURFACE.overviewMarker)) {
	served.stop();
	fail(
		`initialize did not carry the "${SURFACE.name}" overview`,
		`expected it to contain ${JSON.stringify(SURFACE.overviewMarker)}; got: ${JSON.stringify(instructions.split("\n")[0])}`,
	);
}
console.log(`  ✓ initialize carries the surface's overview`);

const listed = new Set<string>(
	((await client.rpc("tools/list", {})).tools as Array<{ name: string }>).map((t) => t.name),
);
const leaked = SURFACE.hidden.filter((name) => listed.has(name));
const lost = SURFACE.kept.filter((name) => !listed.has(name));
if (leaked.length > 0 || lost.length > 0) {
	served.stop();
	fail(
		`tools/list under "${SURFACE.name}" is wrong`,
		[
			leaked.length > 0 ? `still listed: ${leaked.join(", ")}` : "",
			lost.length > 0 ? `missing: ${lost.join(", ")}` : "",
			`served: ${[...listed].join(", ")}`,
		]
			.filter(Boolean)
			.join("\n"),
	);
}
console.log(
	`  ✓ tools/list hides ${SURFACE.hidden.join(", ")} and keeps ${SURFACE.kept.join(", ")}`,
);

const surfaceDocs = await readDocs();
const docsLeaked = SURFACE.hidden.filter((name) => surfaceDocs.names.has(name));
const docsLost = SURFACE.kept.filter((name) => !surfaceDocs.names.has(name));
if (!surfaceDocs.ok || docsLeaked.length > 0 || docsLost.length > 0) {
	served.stop();
	fail(
		`/docs under "${SURFACE.name}" is wrong`,
		[
			`answered ${surfaceDocs.status} ${surfaceDocs.type}`,
			docsLeaked.length > 0 ? `still listed: ${docsLeaked.join(", ")}` : "",
			docsLost.length > 0 ? `missing: ${docsLost.join(", ")}` : "",
		]
			.filter(Boolean)
			.join("\n"),
	);
}
console.log(`  ✓ /docs follows the surface`);

served.stop();
await served.stopped;

/**
 * The wire against `test/fixtures/server-*.json`, recorded from the same app on
 * kit 1.x, and matched exactly. The server runs
 * offline: a key so flows compile, and an API URL nothing listens on.
 */
const OFFLINE = {
	OPENAI_APPS_CHALLENGE_TOKEN: "tok",
	FLOW_STORE: "memory",
	WANIWANI_API_KEY: "wwk_parity_offline",
	WANIWANI_API_URL: "http://127.0.0.1:9",
};
async function compareWire(label: string, fixture: string, extra: Record<string, string>) {
	heading(`Compare the ${label} wire with the kit 1.x recording`);
	const server = await serve({ ...OFFLINE, ...extra });
	const out = join(mkdtempSync(join(tmpdir(), "waniwani-wire-")), `${label}.json`);
	const calls = join(KIT_DIR, "scripts/parity", `${label}.calls.json`);
	run(
		"bun",
		[join(KIT_DIR, "scripts/parity.ts"), "record", `http://localhost:${port}`, out, calls],
		{
			reason: "the served app could not be recorded",
		},
	);
	server.stop();
	await server.stopped;

	const recorded = readFileSync(out, "utf-8");
	const expected = readFileSync(join(KIT_DIR, "test/fixtures", fixture), "utf-8");
	if (JSON.stringify(JSON.parse(recorded)) !== JSON.stringify(JSON.parse(expected))) {
		run(
			"bun",
			[join(KIT_DIR, "scripts/parity.ts"), "diff", join(KIT_DIR, "test/fixtures", fixture), out],
			{
				tolerate: true,
			},
		);
		fail(`the ${label} wire moved from the recording`, "every difference is listed above");
	}
	console.log(`  ✓ tools, resources, results and routes match ${fixture}`);
}

await compareWire("oney", "server-oney.json", {});
await compareWire("oney-lite", "server-oney-lite.json", { WANIWANI_SURFACE: "lite" });

heading("Check the kit and the project declare no retired dependency");
{
	const banned = /^(skybridge|@skybridge\/.*|alpic|@alpic\/.*)$/;
	const manifests = [join(KIT_DIR, "package.json"), join(app, ".waniwani/package.json")];
	for (const file of manifests) {
		const manifest = JSON.parse(readFileSync(file, "utf-8"));
		const found = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]
			.flatMap((field) => Object.keys(manifest[field] ?? {}))
			.filter((name) => banned.test(name));
		if (found.length > 0) fail(`${file} depends on ${found.join(", ")}`);
	}
	console.log("  ✓ neither the kit nor the generated project declares one");
}

heading("Check the generated project and the kit's build name no retired framework");
{
	const retired = /skybridge|alpic/i;
	const found: string[] = [];
	const scan = (dir: string): void => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (entry.name === "node_modules") continue;
			const path = join(dir, entry.name);
			if (entry.isDirectory()) scan(path);
			else if (/\.(js|mjs|ts|tsx|json|html|css|map)$/.test(entry.name)) {
				if (retired.test(readFileSync(path, "utf-8"))) found.push(path);
			}
		}
	};
	scan(join(app, ".waniwani"));
	scan(join(KIT_DIR, "dist"));
	if (found.length > 0) fail(`these files still name one:\n${found.join("\n")}`);
	console.log("  ✓ no generated or built file names Skybridge or Alpic");
}

if (flags["skip-eject"]) {
	console.log(`\n${dim("skipping the eject step")}`);
} else {
	heading("Eject and build with no Waniwani tooling");
	// A fresh directory, so what gets installed and built is the ejected tree
	// and nothing the workspace would have hoisted into it.
	const ejected = mkdtempSync(join(tmpdir(), "waniwani-contract-"));
	try {
		run("node", [CLI, "eject", app, "--out", ejected], {
			reason: "eject does not produce a tree",
		});
		installWorkspaceSdkIfUnpublished(ejected);
		installEjected(ejected);
		run("npm", ["run", "build"], {
			cwd: ejected,
			reason: "the ejected tree does not build on its own",
		});
	} finally {
		rmSync(ejected, { recursive: true, force: true });
	}
}

console.log(`\n${green("✓ the kit holds up its end")}`);

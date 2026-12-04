#!/usr/bin/env node
/**
 * The `waniwani` CLI.
 *
 *   waniwani init     scaffold a new app folder and install it
 *   waniwani check    validate the app folder
 *   waniwani dev      check, generate, run the dev server, watch for changes
 *   waniwani build    check, generate, build for production
 *   waniwani start    run the production build
 *   waniwani eject    write the plumbing into the repo and hand it over
 *
 *   waniwani login    log in to the Waniwani platform
 *   waniwani logout   forget the session
 *   waniwani switch   pick the organization the CLI acts in
 *   waniwani connect  link the folder to an agent, in waniwani.json
 *
 * Every app command scans the app folder, validates it, and generates a
 * complete project under `.waniwani/`. The app repo owns content; this CLI and
 * the runtime own everything else.
 *
 * The platform commands come from `@waniwani/cli`, which installs a `waniwani`
 * binary of its own for servers that are not kit apps. Each binary answers the
 * other's commands, so it does not matter which one a shell finds. A folder
 * linked by `connect` gets more from `dev`: the agent's tunnel and the
 * platform's playground pointed at the local server.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, watch } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
	devScript,
	PLATFORM_COMMANDS,
	Platform,
	PlatformError,
	plan,
	runPlatform,
	serve,
} from "@waniwani/cli";
import { existingPlumbing, generate } from "./codegen.js";
import { loadAppEnv } from "./env.js";
import { init } from "./init.js";
import { banner, bold, dim, endpoint, green, printReport, red, yellow } from "./log.js";
import { PACKAGE_VERSION } from "./manifest.js";
import { firstFreePort, requestedPort } from "./ports.js";
import { scanApp } from "./scan.js";
import type { App, BuildStep, Flags, LineFilter, Override } from "./types.js";
import { validateApp } from "./validate.js";
import { missingOptionalPeers, stageBuildOutput } from "./vercel.js";

/** How a command hands `run()` its stream rewriters and its working directory. */
interface RunOptions {
	cwd: string;
	env?: Record<string, string>;
	shell?: boolean;
	stdoutFilter?: LineFilter;
	stderrFilter?: LineFilter;
}

/** What `prepare()` produced, when the app validated. */
interface Prepared {
	app: App;
	outDir: string;
}

/** The commands a human sits and watches. `check` and `eject` are often scripted. */
const BANNERED = new Set(["init", "dev", "build", "start", "login"]);

/**
 * Diagnostics about this CLI's own machinery: how many project files it copied,
 * which dependencies were overridden, stack traces. None of it is actionable
 * from an app folder, so it is off unless asked for.
 */
const DEBUG = Boolean(process.env.WANIWANI_DEBUG);

/**
 * Every `node_modules/.bin` from the generated project up to the filesystem
 * root. The build shells out to `vite` and `tsc` by bare name.
 */
function binPath(from: string): string {
	const dirs = [];
	let current = resolve(from);
	while (true) {
		dirs.push(join(current, "node_modules", ".bin"));
		const parent = dirname(current);
		if (parent === current) break;
		current = parent;
	}
	return [...dirs, process.env.PATH].join(":");
}

/** Children `run()` started that have not closed, so a shutdown can end them. */
const running = new Set<ChildProcess>();

/**
 * Spawn a child under this CLI's PATH and environment.
 *
 * `stdoutFilter`/`stderrFilter` pipe that one stream through a line rewriter
 * instead of inheriting it. Every unfiltered stream is inherited, so an app's
 * logs arrive untouched.
 *
 * `shell` is for the build steps, which name their command as one string
 * rather than an argv.
 */
function run(
	command: string,
	args: string[],
	{ cwd, env, shell = false, stdoutFilter, stderrFilter }: RunOptions,
): Promise<number> {
	return new Promise<number>((resolvePromise) => {
		const child = spawn(command, args, {
			cwd,
			shell,
			stdio: ["inherit", stdoutFilter ? "pipe" : "inherit", stderrFilter ? "pipe" : "inherit"],
			env: { ...process.env, PATH: binPath(cwd), ...env },
		});
		for (const [stream, filter] of [
			[child.stdout, stdoutFilter],
			[child.stderr, stderrFilter],
		] as const) {
			if (!filter || !stream) continue;
			stream.setEncoding("utf8");
			stream.on("data", filter.write);
			// Registered before the resolving listener, so a held partial line is
			// emitted before the command reports its exit code.
			child.on("close", filter.flush);
		}
		running.add(child);
		child.on("close", () => running.delete(child));
		child.on("close", (code) => resolvePromise(code ?? 1));
		child.on("error", (error) => {
			console.error(red(`failed to run ${command}: ${error.message}`));
			resolvePromise(1);
		});
	});
}

/**
 * Report what the runtime changed about the project's package.json. This is
 * the fleet-wide fix mechanism made visible: every line is a decision taken
 * once here instead of in 30 repos.
 *
 * Every line is about the plumbing rather than the app, so `dev` and `build`
 * print it only under WANIWANI_DEBUG. `eject` prints it unconditionally —
 * there the plumbing becomes the app's to maintain.
 */
function printOverrides(overrides: Override[]): void {
	if (overrides.length === 0) return;
	console.log(`\n${dim("runtime overrides on top of the project files")}`);
	for (const { name, from, to, why, conflict, removed } of overrides) {
		const marker = conflict ? yellow("!") : dim("·");
		const change = removed ? "removed" : from ? `${from} → ${to}` : `+ ${to}`;
		console.log(`  ${marker} ${name} ${dim(change)}`);
		console.log(`    ${dim(why)}`);
	}
}

async function prepare(
	appRoot: string,
	{ quiet = false }: { quiet?: boolean } = {},
): Promise<Prepared | null> {
	const app = scanApp(appRoot);
	const report = await validateApp(app);

	if (!quiet) {
		printReport(app, report);
	}
	if (!report.ok) {
		return null;
	}

	// How many files were copied and which dependencies the runtime overrode are
	// facts about our own machinery, so they are diagnostics.
	const { outDir, overrides, fromProject } = generate(app);
	if (!quiet && DEBUG) {
		console.log(`${dim(`${fromProject.length} project files copied`)}`);
		printOverrides(overrides);
	}
	return { app, outDir };
}

/** The runtime's build steps, from the compiled `build.js` next to this CLI. */
async function loadBuildSteps(outDir: string): Promise<BuildStep[]> {
	const { buildSteps } = (await import(new URL("../build.js", import.meta.url).href)) as {
		buildSteps: (root: string, options: { external: string[] }) => BuildStep[];
	};
	// A dependency's optional peer that nothing installed cannot be resolved by
	// the bundler, so it is left out of the function rather than failing it.
	return buildSteps(outDir, { external: missingOptionalPeers(outDir) });
}

/**
 * Build the generated project for production: compile the server, bundle the
 * widgets, and emit a Vercel Build Output tree, one printed line per step.
 *
 * The tree is emitted inside the generated project and staged at the app root
 * afterwards, which is where Vercel reads one. See ./vercel.js for why that
 * move is what lets an app repo carry no deploy config.
 */
async function build(outDir: string, appRoot: string): Promise<number> {
	console.log(`\n${dim("building for production")}`);
	// The steps read and write relative to the generated project.
	const previousCwd = process.cwd();
	process.chdir(outDir);
	try {
		for (const step of await loadBuildSteps(outDir)) {
			try {
				await step.run?.();
				if (step.command) {
					const code = await run(step.command, [], { cwd: outDir, shell: true });
					if (code !== 0) {
						console.error(`  ${red("✗")} ${step.label}`);
						return code;
					}
				}
			} catch (error) {
				console.error(`  ${red("✗")} ${step.label}`);
				throw error;
			}
			console.log(`  ${green("✓")} ${dim(step.label)}`);
		}
	} finally {
		process.chdir(previousCwd);
	}

	const staged = stageBuildOutput(outDir, appRoot);
	if (staged) {
		console.log(`  ${green("✓")} ${dim("Staging Vercel build output")}`);
	}
	return 0;
}

/**
 * Write the plumbing into the app repo and step out of the way. What comes out
 * is an ordinary Vite and MCP SDK project: a Dockerfile, a vercel.json, and the
 * runtime vendored as readable source. No dependency on this CLI or on Waniwani
 * remains.
 */
async function eject(appRoot: string, flags: Flags): Promise<number> {
	const app = scanApp(appRoot);
	const report = await validateApp(app);
	printReport(app, report);
	if (!report.ok) return 1;

	const outDir = flags.out ? resolve(flags.out) : appRoot;
	const inPlace = outDir === appRoot;

	const clashes = existingPlumbing(outDir);
	if (clashes.length > 0 && !flags.force) {
		console.error(`\n${red("✗")} ${bold("would overwrite existing files")}\n`);
		for (const file of clashes) {
			console.error(`  ${file}`);
		}
		console.error(`\n${dim("pass --force to overwrite, or --out <dir> to write elsewhere")}`);
		return 1;
	}

	const { written, overrides, fromProject, moved } = generate(app, { layout: "eject", outDir });

	console.log(`\n${green("✓")} ${bold("Ejected")} ${dim(`→ ${outDir}`)}\n`);
	for (const file of written) {
		console.log(`  ${file}`);
	}
	console.log(`  ${dim(`+ ${fromProject.length} project files`)}`);
	printOverrides(overrides);

	console.log(`\n${bold("What changed")}`);
	if (moved.length > 0) {
		console.log(
			`  ${dim("·")} your source ${bold("moved")} under ${bold("src/app/")}: ${moved.join(", ")}`,
		);
		console.log(`    ${dim("TypeScript compiles from src/ — nothing outside it can be an input")}`);
	}
	console.log(
		`  ${dim("·")} the runtime is now yours, vendored as source in ${bold("src/_runtime/")}`,
	);
	console.log(`  ${dim("·")} @waniwani/kit imports point at src/_runtime/ — drop the dependency`);
	console.log(
		`  ${dim("·")} widgets/<name>/ no longer becomes a view — add ${bold("src/views/<name>.tsx")} by hand`,
	);
	if (inPlace) {
		console.log(`  ${dim("·")} ${bold(".waniwani/")} is dead weight — delete it`);
	}

	console.log(`\n${bold("From here")}`);
	console.log(`  npm install && npm run dev`);
	console.log(`\n${yellow("!")} ${dim("one way — nothing turns an ejected repo back")}`);
	return 0;
}

/** Mirror app-folder edits into the build output; tsx and Vite do the rest. */
function watchApp(appRoot: string): void {
	let pending: NodeJS.Timeout | undefined;
	const rebuild = () => {
		clearTimeout(pending);
		pending = setTimeout(async () => {
			const app = scanApp(appRoot);
			const report = await validateApp(app);
			if (!report.ok) {
				printReport(app, report);
				return;
			}
			// Rewriting the output restarts the server and triggers Vite HMR.
			generate(app);
			console.log(dim(`[waniwani] regenerated ${new Date().toLocaleTimeString()}`));
		}, 120);
	};

	for (const dir of ["tools", "widgets", "flows", "api", "well-known"]) {
		const path = join(appRoot, dir);
		if (existsSync(path)) {
			watch(path, { recursive: true }, rebuild);
		}
	}
	const config = join(appRoot, "waniwani.config.ts");
	if (existsSync(config)) {
		watch(config, rebuild);
	}
}

/**
 * The type errors `tsc --watch` finds, one line each. Its own status lines
 * ("Starting compilation", "Found 0 errors") are dropped: a clean compile says
 * nothing.
 */
function typeErrors(): LineFilter {
	let buffered = "";
	const emit = (line: string) => {
		if (/error TS\d+/.test(line)) console.error(`${yellow("!")} ${line.trim()}`);
	};
	return {
		write(chunk) {
			buffered += chunk;
			const lines = buffered.split("\n");
			buffered = lines.pop() ?? "";
			for (const line of lines) emit(line);
		},
		flush() {
			emit(buffered);
			buffered = "";
		},
	};
}

/**
 * The dev server: the generated project's `src/server.ts` under `tsx watch`,
 * which serves the widgets through Vite with hot reload, and `tsc --watch`
 * beside it for type errors. A port asked for is used as it is; otherwise the
 * first free one from 3000.
 */
async function devServer(outDir: string, port?: number): Promise<number> {
	const chosen = port ?? (await firstFreePort(3000));
	if (port === undefined && chosen !== 3000) console.log(dim(`  3000 in use`));
	console.log(endpoint("server", `http://localhost:${chosen}/mcp`));
	void run("tsc", ["--noEmit", "--watch", "--preserveWatchOutput"], {
		cwd: outDir,
		stdoutFilter: typeErrors(),
	});
	return run("tsx", ["watch", "--clear-screen=false", "src/server.ts"], {
		cwd: outDir,
		env: { PORT: String(chosen), NODE_ENV: "development" },
	});
}

/**
 * Flags that take a value; everything else is a boolean switch. `template` is
 * read only to refuse it, so its value is not taken for the app directory.
 */
const VALUE_FLAGS = new Set(["out", "name", "host", "port", "region", "template"]);

/** Why the project files are not a template any more: every refusal says it. */
const SHIPS_INSIDE = "the project files ship inside @waniwani/kit";

/**
 * A port asked for (the platform link's, then `PORT`), with the warning for a
 * `PORT` that is not one.
 */
function askedPort(linkPort: number | undefined): number | undefined {
	const asked = requestedPort(linkPort, process.env);
	if (asked.warning) console.warn(yellow(`! ${asked.warning}`));
	return asked.port;
}

/**
 * `--out dir` / `--name=oney` alongside a positional app directory.
 *
 * `--no-install` sets `install` to false, so a switch that is on by default is
 * read as one flag with two states instead of two flags a caller can set to
 * contradict each other.
 */
function parseArgs(argv: string[]): { flags: Flags; positional: string[] } {
	const flags: Flags = {};
	const positional: string[] = [];
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i] as string;
		if (!arg.startsWith("--")) {
			positional.push(arg);
			continue;
		}
		const [name, inline] = arg.slice(2).split("=") as [string, string | undefined];
		if (name.startsWith("no-")) {
			flags[name.slice(3)] = false;
			continue;
		}
		flags[name] = VALUE_FLAGS.has(name) ? (inline ?? argv[++i]) : true;
	}
	return { flags, positional };
}

async function main(): Promise<void> {
	const [command = "dev", ...rest] = process.argv.slice(2);
	const { flags, positional } = parseArgs(rest);
	const appRoot = resolve(positional[0] ?? process.cwd());

	// Both chose where the project files came from. Building without them would
	// produce something else than asked, so they stop the command instead.
	if (!PLATFORM_COMMANDS.has(command)) {
		if ("template" in flags) throw new Error(`--template is gone: ${SHIPS_INSIDE}`);
		if (process.env.WANIWANI_TEMPLATE) {
			throw new Error(`WANIWANI_TEMPLATE is gone: ${SHIPS_INSIDE}`);
		}
	}

	if (BANNERED.has(command)) {
		banner(PACKAGE_VERSION);
	}

	// Before anything is spawned, so every child inherits the app's variables
	// whatever order its modules evaluate in. `init` has no app to read yet.
	if (command !== "init") {
		loadAppEnv(appRoot);
	}

	if (command === "init") {
		// Whether a directory was named matters only here: with none, the answer to
		// the one question decides where the app goes.
		process.exit(await init(appRoot, flags, { targeted: positional.length > 0 }));
	}

	if (command === "check") {
		const app = scanApp(appRoot);
		const report = await validateApp(app);
		printReport(app, report);
		process.exit(report.ok ? 0 : 1);
	}

	if (PLATFORM_COMMANDS.has(command)) {
		process.exit(await runPlatform(process.argv.slice(2)));
	}

	if (command === "dev") {
		// Not a kit app: `@waniwani/cli` runs the folder's own `dev` script, linked.
		if (!scanApp(appRoot).configFile && devScript(appRoot)) {
			process.exit(await runPlatform(["dev", ...rest]));
		}

		// Questions first, so none of them lands in the middle of the build check.
		const platform = new Platform(appRoot);
		const link = await plan(platform, flags, { required: false });
		const prepared = await prepare(appRoot);
		if (!prepared) process.exit(1);
		watchApp(appRoot);
		process.exit(
			await serve(devServer(prepared.outDir, askedPort(link?.port)), platform, link, {
				stopChildren: () => {
					for (const child of running) child.kill("SIGTERM");
				},
			}),
		);
	}

	if (command === "build") {
		const prepared = await prepare(appRoot);
		if (!prepared) process.exit(1);
		const code = await build(prepared.outDir, prepared.app.root);
		if (code !== 0) process.exit(code);
		console.log(`\n${green("✓")} built ${bold(prepared.outDir)}`);
		process.exit(0);
	}

	if (command === "start") {
		const outDir = join(appRoot, ".waniwani");
		if (!existsSync(join(outDir, "dist"))) {
			console.error(red("no build output — run `waniwani build` first"));
			process.exit(1);
		}
		const port = String(askedPort(undefined) ?? (await firstFreePort(3000)));
		console.log(endpoint("server", `http://localhost:${port}/mcp`));
		process.exit(
			await run("node", ["dist/server.js"], {
				cwd: outDir,
				env: { NODE_ENV: "production", PORT: port },
			}),
		);
	}

	if (command === "eject") {
		process.exit(await eject(appRoot, flags));
	}

	console.error(red(`unknown command: ${command}`));
	console.error(dim("usage: waniwani <init|check|dev|build|start|eject> [dir]"));
	console.error(dim("       waniwani <login|logout|connect> [dir]"));
	console.error(dim("       waniwani switch [org]"));
	process.exit(1);
}

try {
	await main();
} catch (error) {
	// Generation failures are expected conditions, reported as one line.
	console.error(`\n${red("✗")} ${error instanceof Error ? error.message : String(error)}`);
	if (DEBUG) {
		console.error(error);
	} else if (!(error instanceof PlatformError)) {
		// A PlatformError already says what to do; its stack says nothing more.
		console.error(dim("set WANIWANI_DEBUG=1 for the stack trace"));
	}
	process.exit(1);
}

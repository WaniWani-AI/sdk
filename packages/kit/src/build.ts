/**
 * The production build of a generated project, as a list of labelled steps:
 * compile the server, bundle the widgets, and write a Vercel Build Output tree
 * with the server as one function and the bundles as static files.
 *
 * `waniwani build` runs these steps and reports each one. An ejected project
 * runs this file directly (`node src/_runtime/build.ts`), which is why it
 * imports nothing from its own folder: Node strips the types from this one file
 * and runs it as it is.
 */

import { spawn } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type BuildStep = { label: string; run?: () => unknown; command?: string };

const FUNCTION_NAME = "mcp";

const ROUTES = {
	version: 3,
	routes: [
		{ src: "/assets/(.*)", headers: { "Access-Control-Allow-Origin": "*" }, continue: true },
		{ handle: "filesystem" },
		{ src: "/(.*)", dest: `/${FUNCTION_NAME}` },
	],
};

const FUNCTION_CONFIG = {
	runtime: "nodejs22.x",
	handler: "index.js",
	launcherType: "Nodejs",
	shouldAddHelpers: true,
};

/**
 * Whether the project has a widget to bundle: `src/views/<name>.tsx` or
 * `src/views/<name>/index.tsx`, the views `discoverViews` in `./vite.ts` bundles.
 * It is a copy of that scan rather than an import, because this file imports
 * nothing from its own folder; a test holds the two to the same answers.
 */
export function hasViews(root: string): boolean {
	const dir = join(root, "src", "views");
	if (!existsSync(dir)) return false;
	return readdirSync(dir, { withFileTypes: true }).some((entry) => {
		if (entry.isDirectory()) {
			return ["index.tsx", "index.jsx"].some((file) => existsSync(join(dir, entry.name, file)));
		}
		const match = /^(.+)\.(tsx|jsx)$/.exec(entry.name);
		return Boolean(match?.[1] && match[1] !== "index");
	});
}

/**
 * `.vercel/output/`: the compiled server bundled into one function with its
 * dependencies, and the widget bundles as static files. The manifest is
 * compiled into the function, which has no `dist/` to read it from.
 *
 * @param external packages esbuild must leave out of the bundle
 */
export async function emitVercelOutput(root: string, external: string[] = []): Promise<void> {
	const outputDir = join(root, ".vercel", "output");
	const functionDir = join(outputDir, "functions", `${FUNCTION_NAME}.func`);
	rmSync(outputDir, { recursive: true, force: true });
	mkdirSync(functionDir, { recursive: true });

	const manifestPath = join(root, "dist", "assets", ".vite", "manifest.json");
	const manifest = existsSync(manifestPath) ? readFileSync(manifestPath, "utf-8") : "{}";

	const { build } = await import("esbuild");
	await build({
		entryPoints: [join(root, "dist", "server.js")],
		bundle: true,
		platform: "node",
		target: "node22",
		format: "esm",
		outfile: join(functionDir, "index.js"),
		// Production branches only: the development server and Vite drop out.
		define: {
			"process.env.NODE_ENV": '"production"',
			__WANIWANI_VITE_MANIFEST__: manifest,
		},
		external: ["vite", ...external],
		// A native addon cannot be inlined: it is copied next to the function.
		loader: { ".node": "file" },
		// ESM output lacks the CommonJS globals some dependencies reach for.
		banner: {
			js: "import{createRequire}from'node:module';const require=createRequire(import.meta.url);",
		},
	});
	writeFileSync(
		join(functionDir, ".vc-config.json"),
		`${JSON.stringify(FUNCTION_CONFIG, null, 2)}\n`,
	);
	writeFileSync(
		join(functionDir, "package.json"),
		`${JSON.stringify({ type: "module" }, null, 2)}\n`,
	);

	const assets = join(root, "dist", "assets");
	const staticAssets = join(outputDir, "static", "assets");
	if (existsSync(assets)) {
		cpSync(assets, staticAssets, { recursive: true });
	} else {
		mkdirSync(staticAssets, { recursive: true });
	}
	writeFileSync(join(outputDir, "config.json"), `${JSON.stringify(ROUTES, null, 2)}\n`);
}

/**
 * `_redirects` and `_headers` beside the bundles, for a static host that reads
 * them: the double `/assets/assets/` path Vite emits resolves, and every bundle
 * answers cross-origin requests.
 */
function emitAssetRules(root: string): void {
	const assets = join(root, "dist", "assets");
	mkdirSync(assets, { recursive: true });
	writeFileSync(join(assets, "_redirects"), "/assets/assets/* /assets/:splat 200\n");
	writeFileSync(join(assets, "_headers"), "/assets/*\n  Access-Control-Allow-Origin: *\n");
}

export function buildSteps(
	root: string,
	{ external = [] }: { external?: string[] } = {},
): BuildStep[] {
	return [
		{
			label: "Compiling server",
			run: () => rmSync(join(root, "dist"), { recursive: true, force: true }),
			command: "tsc -b --force",
		},
		...(hasViews(root) ? [{ label: "Building widgets", command: "vite build" }] : []),
		{ label: "Emitting static asset rules", run: () => emitAssetRules(root) },
		{ label: "Emitting Vercel build output", run: () => emitVercelOutput(root, external) },
	];
}

/** Every `node_modules/.bin` from `root` up, so `tsc` and `vite` resolve by name. */
function binPath(root: string): string {
	const dirs: string[] = [];
	for (let dir = resolve(root); ; dir = dirname(dir)) {
		dirs.push(join(dir, "node_modules", ".bin"));
		if (dirname(dir) === dir) break;
	}
	return [...dirs, process.env.PATH].join(delimiter);
}

function shell(command: string, cwd: string): Promise<number> {
	return new Promise((done) => {
		const child = spawn(command, {
			cwd,
			shell: true,
			stdio: "inherit",
			env: { ...process.env, PATH: binPath(cwd) },
		});
		child.on("close", (code) => done(code ?? 1));
		child.on("error", () => done(1));
	});
}

/** Run the steps in `root`, one line each. Returns the exit code. */
export async function runBuild(
	root: string,
	steps: BuildStep[] = buildSteps(root),
): Promise<number> {
	for (const step of steps) {
		await step.run?.();
		if (step.command) {
			const code = await shell(step.command, root);
			if (code !== 0) {
				console.error(`  ✗ ${step.label}`);
				return code;
			}
		}
		console.log(`  ✓ ${step.label}`);
	}
	return 0;
}

/**
 * Whether node started `moduleUrl` as its entry script (`argv1` is
 * `process.argv[1]`). Both sides are compared as real paths: a package manager
 * that links packages starts the script through a symlink, and node resolves
 * the module's own URL to the target.
 */
export function isEntryPoint(argv1: string | undefined, moduleUrl: string): boolean {
	if (!argv1) return false;
	const real = (path: string) => {
		try {
			return realpathSync(path);
		} catch {
			return resolve(path);
		}
	};
	return real(argv1) === real(fileURLToPath(moduleUrl));
}

// Run directly: the ejected project's `npm run build`, from its root.
if (isEntryPoint(process.argv[1], import.meta.url)) {
	process.exit(await runBuild(process.cwd()));
}

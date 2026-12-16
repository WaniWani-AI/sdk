/**
 * Turn an app folder into a complete project.
 *
 * The project files (the server entry, the Vite and TypeScript configs, the
 * Tailwind entry, the deploy files) are this package's own, under
 * `templates/project/`, and are copied as they are. Only files that depend on
 * the app's contents are generated here.
 *
 * The project's `src/server.ts` is one call to `serve()` from
 * `@waniwani/kit/server`. The generator writes `src/waniwani.ts`, holding the
 * app's identity and its registrations, and one entry per widget under
 * `src/views/`.
 *
 * Two layouts come out of the same generator:
 *
 * - `build` writes `.waniwani/`, the equivalent of `.next/`. Disposable,
 *   gitignored, regenerated on every command. The app source is copied under
 *   `src/app/` so the output is self-contained, and `@waniwani/kit` is an
 *   ordinary dependency of it.
 *
 * - `eject` writes the same files into the app repo itself, moving the app's
 *   source under `src/app/` as it goes (TypeScript compiles from `src/` and
 *   nothing outside it can be an input). Here the runtime is vendored in as
 *   readable source and every `@waniwani/kit` specifier is rewritten to point at
 *   it, so the result is an ordinary Vite and MCP SDK project with no
 *   dependency on this CLI, this package, or Waniwani.
 */

import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { MANIFEST, PACKAGE_VERSION, PROJECT_DIR, RUNTIME_SRC } from "./manifest.js";
import { compare, floorOf, installable } from "./peers.js";
import type {
	App,
	AppWidget,
	DependencyField,
	GenerateResult,
	Layout,
	LayoutName,
	Override,
	PackageManifest,
	Provenance,
} from "./types.js";

/**
 * A dependency the runtime forces or adds, and why. The `why` reaches the
 * developer verbatim, so it says what the decision buys rather than restating it.
 */
interface Pin {
	version: string;
	why: string;
}

/** A peer floor: checked against what the merge produced, never forced over it. */
interface Floor {
	why: string;
}

/** Overrides grouped by the manifest field they apply to. */
type PinGroup = Partial<Record<DependencyField, Record<string, Pin>>>;

/** As much of a biome config as `generateBiome` rescopes. */
interface BiomeConfig {
	/** False marks the config as nested under an outer one. See `generateBiome`. */
	root?: boolean;
	files?: { includes?: string[]; [key: string]: unknown };
	[key: string]: unknown;
}

/**
 * A version this package declares, read back out so it is stated once.
 *
 * Every version the generator adds to an app is a version this package was
 * built and verified against, which makes this manifest the only honest source
 * for it. A second literal for the same range would give one fact two homes,
 * and a bump could update either one alone.
 *
 * Missing throws rather than defaults. `undefined` here would land in a
 * generated `package.json` as a dependency with no version and fail at install
 * time in someone else's project, a long way from the rename that caused it.
 */
function declared(name: string, field: DependencyField = "dependencies"): string {
	const version = MANIFEST[field]?.[name];
	if (!version) {
		throw new Error(
			`@waniwani/kit declares no ${field}.${name}, and the generator adds it to apps — ` +
				"add it back to packages/kit/package.json or drop it from VENDORED",
		);
	}
	return version;
}

/**
 * The project files, on disk under `templates/project/`. A dotfile loses its dot
 * there, because npm drops some dotfiles from a published tarball, and gets it
 * back on the way out.
 */
const DOTFILES: Record<string, string> = {
	gitignore: ".gitignore",
	dockerignore: ".dockerignore",
	"env.example": ".env.example",
	nvmrc: ".nvmrc",
};

/**
 * Project files a build leaves out. `.waniwani/` is disposable output: a
 * `.gitignore` inside it would stop `vercel deploy` uploading anything, and the
 * stub `src/waniwani.ts` is replaced by the generated one.
 */
const BUILD_EXCLUDE = [".gitignore"];

/** Files an ejected repo keeps when it already has them. `.gitignore` is merged instead. */
const PRESERVE = [".env.example", ".nvmrc", "biome.json", ".editorconfig"];

/**
 * The Tailwind entry every generated widget imports. Its `@import url(...)`
 * origins are added to every widget's CSP.
 */
const STYLE_ENTRY = "src/index.css";

/**
 * Peer floors, checked against what the merge produced rather than forced over
 * it.
 *
 * `@waniwani/sdk` is a required peer (see the manifest's `//sdk` note), so the
 * app or the project files name the version and this states the floor
 * underneath both. Forcing a version instead would leave an app that disagrees
 * with two copies in the tree: `createFlow()` compiling against the app's while
 * this runtime registers the result against the kit's.
 *
 * Absent is filled in, and below the floor is reported. Nothing is forced
 * upward: an app on a newer SDK than the project files ask for is an app that
 * upgraded, and overwriting that is how the second copy got there in the first
 * place. The floor an app can act on is checked earlier, in `checkPeers` in
 * `./validate.js`.
 */
const FLOORS: Partial<Record<DependencyField, Record<string, Floor>>> = {
	dependencies: {
		"@waniwani/sdk": {
			why: "below this, a flow drops every answer the user gives before its question and asks it again, and neverPrefilled() does not exist to keep a consent or a widget pick out of the model's reach",
		},
	},
};

/**
 * What the vendored runtime needs declared, for the eject layout only.
 *
 * A build reaches the runtime through `@waniwani/kit`, which brings these as
 * its own dependencies. Ejecting drops the package and copies `src/` in as
 * source, and its imports come with it: the vendored tree imports each of these
 * by name, and `tsc` needs their types.
 */
const VENDORED: PinGroup = {
	dependencies: {
		"@modelcontextprotocol/ext-apps": {
			version: declared("@modelcontextprotocol/ext-apps"),
			why: "the vendored widget runtime speaks MCP Apps through it",
		},
		express: { version: declared("express"), why: "the vendored runtime imports express" },
		cors: { version: declared("cors"), why: "the vendored runtime mounts CORS per endpoint" },
	},
	devDependencies: {
		"@babel/core": {
			version: declared("@babel/core"),
			why: "the vendored Vite plugin rewrites data-llm attributes with it",
		},
		"@types/babel__core": {
			version: declared("@types/babel__core"),
			why: "the vendored Vite plugin is typed against it",
		},
		esbuild: {
			version: declared("esbuild"),
			why: "the vendored build bundles the server into a Vercel function with it",
		},
		"@types/express": {
			version: declared("@types/express"),
			why: "the vendored runtime is typed against express",
		},
		"@types/cors": { version: declared("@types/cors"), why: "same, for cors" },
	},
};

/**
 * A build's scripts. `waniwani build` drives the real build from the app root;
 * inside `.waniwani/` the runtime is a package, not `src/_runtime/`, so the
 * project's own `npm run build` runs the same steps from the installed kit and
 * writes the same deploy output, which its `vercel.json` builds with. The kit is
 * imported by name, so it resolves wherever it is installed: in `.waniwani/`,
 * in the app folder above it, or at a workspace root.
 */
export const BUILD_SCRIPTS: Record<string, string> = {
	build:
		"node --input-type=module -e \"const { runBuild } = await import('@waniwani/kit/build'); process.exit(await runBuild(process.cwd()));\"",
};

/**
 * Where each layout puts things, relative to the project root.
 *
 * Both put the app's source under `src/app/`. The project compiles with
 * `rootDir` set to `src/`, so the compiled server lands at `dist/server.js`,
 * where every start command and the Vercel bundle look for it, and every input
 * has to sit under `src/`.
 *
 * So the layouts differ in where they write and how they reach the runtime, not
 * in how they arrange source:
 *
 * - `build` writes to `.waniwani/` and depends on `@waniwani/kit` by name.
 * - `eject` writes to the app repo and vendors the runtime as source.
 */
const LAYOUTS: Record<LayoutName, Layout> = {
	build: { appDir: "src/app", runtimeDir: "src/_runtime", vendored: false },
	eject: { appDir: "src/app", runtimeDir: "src/_runtime", vendored: true },
};

/** Where the app's source sits, as seen from `src/`. */
function appFrom(layout: Layout): string {
	return `./${basename(layout.appDir)}`;
}

/** Files and folders that are never part of an app's source. */
const NOT_SOURCE = new Set([
	".waniwani",
	"node_modules",
	"package.json",
	"dist",
	"public",
	".env",
	".env.local",
	// Generated in an ejected repo. Copying them back in would fold one eject's
	// output into the next one's input.
	"src",
	// Deploy config and staged build output belong to the repo, not to the app's
	// source. `.vercel/output` is a whole function bundle, so copying it in would
	// fold a build's output into the next build's input.
	".vercel",
	"vercel.json",
	// The repo's own, not the app's. An in-place eject moves what it copies, and
	// a README that reappears under `src/app/` is a bad surprise.
	"README.md",
	"LICENSE",
	// Lockfiles describe the repo's install, and the generated package.json is
	// not the one they were resolved against.
	"bun.lock",
	"bun.lockb",
	"package-lock.json",
	"pnpm-lock.yaml",
	"yarn.lock",
]);

/** Files the generator writes itself, on top of the project files. */
const GENERATED = ["src/waniwani.ts", "tsconfig.json", "package.json", ".waniwani.json"];

/** Project files `generate()` replaces with its own version: `biome.json` whenever it is copied. */
const REPLACED = [...GENERATED, "biome.json"];

/**
 * Where a build puts the app's own package.json and lockfile for the Docker
 * image to install from. The generated package.json is another manifest, which
 * the app's lockfile does not describe, so the two cannot sit side by side.
 */
const LOCKFILE_DIR = "lockfile";

/** The lockfiles the Dockerfile installs from, in the order it prefers them. */
const LOCKFILES = ["bun.lock", "package-lock.json"];

/** Where a build records what it wrote, for the next build to clean up after. */
const PROVENANCE = ".waniwani.json";

/** `select-plan` -> `selectPlan`, for generated identifiers. */
function camel(name: string): string {
	return name.replace(/[-_](.)/g, (_, char) => char.toUpperCase()).replace(/[^a-zA-Z0-9]/g, "");
}

/** Every file under `dir`, depth first. */
function* walk(dir: string): Generator<string> {
	for (const entry of readdirSync(dir)) {
		const path = join(dir, entry);
		if (statSync(path).isDirectory()) {
			yield* walk(path);
		} else {
			yield path;
		}
	}
}

/**
 * Write `file` unless it already holds `contents`. `waniwani dev` regenerates
 * the output on every save, and a write with the same contents still restarts
 * `tsx watch` (which drops Vite's hot reload) and reloads a view entry in Vite.
 */
function write(file: string, contents: string | Buffer): void {
	if (existsSync(file) && readFileSync(file).equals(Buffer.from(contents))) return;
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, contents);
}

/** Copy one file, unless the destination already holds the same bytes. */
function copyFile(source: string, destination: string): void {
	write(destination, readFileSync(source));
}

/** Every file under `dir` as a path relative to it, slash-separated. */
function* relativeFiles(dir: string, prefix = ""): Generator<string> {
	for (const entry of readdirSync(dir)) {
		const path = join(dir, entry);
		const rel = prefix ? `${prefix}/${entry}` : entry;
		if (statSync(path).isDirectory()) {
			yield* relativeFiles(path, rel);
		} else {
			yield rel;
		}
	}
}

/** The JSON project file `file`, parsed. */
function readProjectJson(file: string): PackageManifest {
	return JSON.parse(readFileSync(join(PROJECT_DIR, file), "utf-8")) as PackageManifest;
}

/** Each project file: where it sits under `templates/project/`, and where it goes. */
function projectFiles(): Array<{ from: string; to: string }> {
	return [...relativeFiles(PROJECT_DIR)].map((file) => ({
		from: file,
		to: DOTFILES[file] ?? file,
	}));
}

/**
 * Add whatever the project ignores that the app does not already, without
 * disturbing a line the app wrote.
 */
function mergeGitignore(destination: string, source: string): boolean {
	const existing = existsSync(destination) ? readFileSync(destination, "utf-8") : "";
	const known = new Set(existing.split("\n").map((line) => line.trim()));
	const additions = readFileSync(source, "utf-8")
		.split("\n")
		.filter((line) => line.trim() && !line.trim().startsWith("#") && !known.has(line.trim()));

	if (additions.length === 0) return false;
	const prefix = existing && !existing.endsWith("\n") ? "\n" : "";
	writeFileSync(
		destination,
		`${existing}${prefix}\n# from @waniwani/kit\n${additions.join("\n")}\n`,
	);
	return true;
}

/**
 * Copy the project files into the output.
 *
 * Precedence is project < app < generated: this runs before the app's source
 * and before the generated files, so both win any collision. `PRESERVE` is the
 * one exception, and only when ejecting: there the destination is the app's own
 * repo, so a file it already owns outranks the kit's.
 */
function copyProject(root: string, layout: Layout, layoutName: LayoutName): string[] {
	const copied: string[] = [];
	for (const { from, to } of projectFiles()) {
		if (layoutName === "build" && BUILD_EXCLUDE.includes(to)) continue;
		const destination = join(root, to);
		if (layout.vendored && existsSync(destination)) {
			if (PRESERVE.includes(to)) continue;
			if (to === ".gitignore") {
				if (mergeGitignore(destination, join(PROJECT_DIR, from))) copied.push(to);
				continue;
			}
		}
		// `generate()` writes these right after, so in the build output, which
		// `waniwani dev` regenerates on every save, the template's copy would
		// write each of them twice. Ejecting keeps the copy: in place, the app's
		// package.json is read after it.
		const replaced = layoutName === "build" && REPLACED.includes(to);
		if (!replaced) copyFile(join(PROJECT_DIR, from), destination);
		copied.push(to);
	}
	return copied;
}

/**
 * Rewrite `@waniwani/kit` imports to relative paths into the vendored runtime,
 * so the output runs under plain node with no path mapping.
 *
 * The quotes are part of the pattern, and the subpath alternation is closed:
 * `@waniwani/sdk` and `@waniwani/kit/anything-else` cannot match, so the app's
 * other Waniwani imports survive an eject untouched.
 */
function rewriteRuntimeImports(
	source: string,
	fromFile: string,
	outDir: string,
	runtimeDir: string,
): string {
	const toRuntime = (file: string) => {
		const path = relative(dirname(fromFile), join(outDir, runtimeDir, file)).replace(/\\/g, "/");
		return path.startsWith(".") ? path : `./${path}`;
	};

	return source.replace(
		/(["'])@waniwani\/kit(\/(?:web|server|vite))?\1/g,
		(_match: string, quote: string, subpath?: string) => {
			const file = subpath ? `${subpath.slice(1)}.js` : "index.js";
			return `${quote}${toRuntime(file)}${quote}`;
		},
	);
}

/** Point every copied or in-place source file at the vendored runtime. */
function rewriteTree(dir: string, outDir: string, runtimeDir: string): void {
	for (const file of walk(dir)) {
		if (!/\.(ts|tsx|mts|js|jsx)$/.test(file)) continue;
		const contents = readFileSync(file, "utf-8");
		const rewritten = rewriteRuntimeImports(contents, file, outDir, runtimeDir);
		if (rewritten !== contents) {
			writeFileSync(file, rewritten);
		}
	}
}

/**
 * Copy the app source into the output. The whole folder comes across, not just
 * the convention directories, so an app can keep shared modules (`lib/`,
 * `data/`, whatever) and import them relatively as in any other project.
 *
 * `cpSync` refuses to copy a directory into itself and the build output lives
 * inside the app, so the tree is walked by hand. Only changed files are written,
 * and a file the app no longer has is removed, so a save in `waniwani dev`
 * touches the one file it changed.
 *
 * @returns the destination paths the app source accounts for
 */
function copyAppSource(from: string, to: string, kept = new Set<string>()): Set<string> {
	mkdirSync(to, { recursive: true });
	kept.add(to);
	for (const entry of readdirSync(from)) {
		if (!isAppSource(from, entry)) continue;
		const source = join(from, entry);
		const destination = join(to, entry);
		if (statSync(source).isDirectory()) {
			copyAppSource(source, destination, kept);
		} else {
			copyFile(source, destination);
			kept.add(destination);
		}
	}
	return kept;
}

/** Remove everything under `dir` that `kept` does not name. */
function removeStale(dir: string, kept: Set<string>): void {
	for (const entry of readdirSync(dir)) {
		const path = join(dir, entry);
		if (!kept.has(path)) {
			rmSync(path, { recursive: true, force: true });
		} else if (statSync(path).isDirectory()) {
			removeStale(path, kept);
		}
	}
}

/**
 * One definition of "the app's source", so a move cannot delete something the
 * copy did not take. Dotfiles are tooling rather than source, except the ones an
 * app repo needs.
 */
function isAppSource(dir: string, entry: string): boolean {
	if (NOT_SOURCE.has(entry)) return false;
	if (entry.startsWith(".") && entry !== ".env.example") return false;
	return existsSync(join(dir, entry));
}

/**
 * Delete the originals after an in-place eject has copied them under `src/app/`.
 * Driven by the same predicate as the copy, so the two cannot disagree about
 * what counts as source.
 *
 * @returns the top-level entries removed, for the CLI to report
 */
function removeAppSource(appRoot: string): string[] {
	const removed: string[] = [];
	for (const entry of readdirSync(appRoot)) {
		if (!isAppSource(appRoot, entry)) continue;
		rmSync(join(appRoot, entry), { recursive: true, force: true });
		removed.push(entry);
	}
	return removed;
}

/**
 * Origins the project's Tailwind entry loads from, for the widget CSP.
 *
 * Every generated view imports `src/index.css`, so whatever it reaches out to is
 * reached out to by every widget in every app. A host that enforces the widget
 * CSP — ChatGPT does — drops those requests unless the tool declares the origin,
 * and a blocked webfont does not error: the design token `--font-sans: "Inter"`
 * just falls through to `system-ui`, and the widget looks subtly wrong. Reading
 * it off the stylesheet keeps the two in step without an app author knowing the
 * project's font is a font at all.
 *
 * Companions cover the split-origin case, where fetching the declared URL
 * produces requests to a second host that no amount of reading this file can
 * reveal: `fonts.googleapis.com` serves a stylesheet whose `src` points at
 * `fonts.gstatic.com`. Declaring the first without the second buys nothing.
 */
const STYLE_ORIGIN_COMPANIONS: Record<string, string[]> = {
	"https://fonts.googleapis.com": ["https://fonts.gstatic.com"],
};

function projectStyleDomains(): string[] {
	const css = readFileSync(join(PROJECT_DIR, STYLE_ENTRY), "utf-8");
	const origins = new Set<string>();

	for (const match of css.matchAll(/https:\/\/[^\s"')]+/g)) {
		let origin: string;
		try {
			origin = new URL(match[0] as string).origin;
		} catch {
			continue;
		}
		origins.add(origin);
		for (const companion of STYLE_ORIGIN_COMPANIONS[origin] ?? []) {
			origins.add(companion);
		}
	}

	return [...origins].sort();
}

// ------------------------------------------------------------ generated files

function generateServerApp(
	app: App,
	layout: Layout,
	{
		runtime,
		styleDomains,
		version,
	}: { runtime: Runtime; styleDomains: string[]; version?: string },
): string {
	const from = appFrom(layout);

	const imports = [
		`import { config as loadEnv } from "dotenv";`,
		`import {`,
		`	type AppDefinition,`,
		`	type AppServer,`,
		`	registerApp as register,`,
		`	resolveSurface,`,
		`} from "${runtime.server}";`,
		`import config from "${from}/waniwani.config.js";`,
		...app.tools.map((t) => `import tool_${camel(t.name)} from "${from}/tools/${t.name}.js";`),
		...app.widgets.map(
			(w) => `import widget_${camel(w.name)} from "${from}/widgets/${w.name}/widget.js";`,
		),
		...app.flows.map((f) => `import flow_${camel(f.name)} from "${from}/flows/${f.name}.js";`),
		// `segments` opens with the mount folder, so it spells both the path on disk
		// and an identifier that cannot collide with the other mount's.
		...app.endpoints.map(
			(e) =>
				`import endpoint_${camel(e.segments.join("-"))} from "${from}/${e.segments.join("/")}.js";`,
		),
	].filter(Boolean);

	const list = (items: string[]) =>
		items.length === 0 ? "[]" : `[\n\t\t${items.join(",\n\t\t")},\n\t]`;

	return `// Generated from the app folder. \`src/server.ts\` serves the app this file
// describes: the kit builds the server, and this is what the app adds to it.
${imports.join("\n")}

// The app's .env may sit at the project root or one level above it, depending
// on whether this is a generated build or an ejected project.
loadEnv({ path: ["../.env", ".env"], quiet: true });

// Reads WANIWANI_SURFACE, so after loadEnv. Undefined serves the whole app.
const surface = resolveSurface(config);

// The version the app's package.json carries is the fallback, so a bumped
// release shows up in the connector UI without a second edit here.
export const app: AppDefinition = {
	name: config.name,
	title: config.title,
	version: config.version ?? ${JSON.stringify(version ?? "0.0.0")},
	// The app config calls this \`overview\`, because what an app author writes
	// there is about the app rather than procedure for one tool. \`instructions\`
	// is the MCP field name the server is constructed with.
	instructions: surface?.overview ?? config.overview,
	// Forwarded whole: \`search\` tunes the kit's search tool, \`tracking\`
	// reaches the SDK's withWaniwani().
	search: config.search,
	tracking: config.tracking,
};

export async function registerApp(server: AppServer): Promise<void> {
	await register(server, {
		tools: ${list(app.tools.map((t) => `{ name: "${t.name}", def: tool_${camel(t.name)} }`))},
		widgets: ${list(app.widgets.map((w) => `{ name: "${w.name}", def: widget_${camel(w.name)} }`))},
		flows: ${list(app.flows.map((f) => `flow_${camel(f.name)}`))},
		// Served by the same Express app as /mcp, at the path each file's position
		// produced: /api/... for a widget's fetch, /.well-known/... for whatever
		// asked the app to prove itself. Neither is visible to the model.
		endpoints: ${list(
			app.endpoints.map(
				(e) => `{ path: "${e.path}", def: endpoint_${camel(e.segments.join("-"))} }`,
			),
		)},
		// Read off ${STYLE_ENTRY}, which every widget imports.
		styleDomains: ${list(styleDomains.map((origin) => `"${origin}"`))},
		// Narrows the lists above; absent when WANIWANI_SURFACE is unset.
		surface,
		// The heading and overview of the /docs page, which \`docs: false\` turns off.
		app,
		docs: config.docs,
		// Served at /favicon.svg when the app's config carries one.
		favicon: config.favicon,
	});
}
`;
}

function generateWidgetShim(widget: AppWidget, layout: Layout, runtime: Runtime): string {
	// From `src/views/` up to `src/`, then out to the app's source.
	const from = `../${basename(layout.appDir)}`;
	const dir = `${from}/widgets/${widget.name}`;
	const web = runtime.vendored ? `../${basename(layout.runtimeDir)}/web.js` : runtime.web;

	// The one stylesheet, and the only one: the project's Tailwind entry, which
	// carries the \`@theme\` tokens, the \`dark\` variant, and the base layer. Each
	// widget is a separate bundle, so every one of them pulls it in for itself,
	// and Tailwind emits only the utilities that widget's source uses.
	//
	// No app CSS is imported here on purpose. A widget's styling is utility
	// classes in its \`ui.tsx\`, which is one file to read instead of two and one
	// place for a class name to exist. It also sidesteps Tailwind v4's
	// \`@reference\` requirement: \`@apply\` in a CSS file that does not itself
	// import Tailwind is a build error, and an app's CSS could never import the
	// entry by a path that is valid both in the author's repo and in this tree.
	return `// Generated from widgets/${widget.name}/. The widget's bundle entry.
import "../index.css";
import { mountWidget } from "${web}";
import Component from "${dir}/ui.js";

mountWidget(Component);
`;
}

/** How generated code reaches the runtime: by package name, or into the vendored copy. */
type Runtime = { server: string; index: string; web: string; vendored: boolean };

/**
 * The project's tsconfig, with the changes the generated layout needs.
 * Everything else (target, strictness, JSX) stays what the project file says.
 */
export function generateTsconfig(): PackageManifest {
	const base = readProjectJson("tsconfig.json");
	const compilerOptions = base.compilerOptions as Record<string, unknown> | undefined;
	return {
		...base,
		compilerOptions: {
			...compilerOptions,
			// Generated code is not the app author's to fix.
			noUnusedLocals: false,
			noUnusedParameters: false,
		},
		include: ["src"],
		exclude: ["node_modules", "dist", ".waniwani"],
	};
}

/**
 * The project's biome config, scoped to the app's source as well.
 *
 * A build's copy declares itself nested. Biome 2 refuses to run at all when it
 * discovers a second root config below the first, and it discovers one before
 * any ignore rule gets to filter it out. So an app repo that uses biome would
 * find `biome check` broken by having run `waniwani build` once, in a directory
 * it is meant to ignore. `root: false` marks a config as belonging to an outer
 * one. An ejected repo's copy is the root config, so it says nothing.
 */
function generateBiome(layout: Layout): BiomeConfig {
	// The file says `root: false` because it sits nested inside this repo; an
	// ejected repo's copy is the root config and drops the key.
	const { root: _root, ...base } = readProjectJson("biome.json") as BiomeConfig;
	const nested = layout.vendored ? {} : { root: false };
	const includes = base.files?.includes ?? [];

	// Negated patterns are exclusions and have to stay last to keep their effect.
	const positive = includes.filter((pattern) => !pattern.startsWith("!"));
	const negative = includes.filter((pattern) => pattern.startsWith("!"));
	const app = `${layout.appDir}/**`;

	return {
		...base,
		...nested,
		files: {
			...base.files,
			includes: [
				...positive,
				...(positive.includes(app) ? [] : [app]),
				// Generated and vendored code is not the app author's to fix.
				`!${layout.runtimeDir}/**`,
				"!src/server.ts",
				"!src/views/**",
				...negative,
			],
		},
	};
}

/**
 * The project's package.json, with the app's dependencies merged in and the
 * runtime's decisions on top.
 *
 * @returns the manifest to write, and the overrides for the CLI to report
 */
function generatePackageJson(
	app: App,
	appPackageJson: PackageManifest | undefined,
	layout: Layout,
): { packageJson: PackageManifest; overrides: Override[] } {
	const base = readProjectJson("package.json");
	const overrides: Override[] = [];

	const apply = (
		kind: DependencyField,
		appDeps: Record<string, string>,
	): Record<string, string> => {
		const merged: Record<string, string> = { ...base[kind], ...appDeps };

		// An app or the project declaring its own keeps it, and only where the
		// runtime arrives as source rather than as a package.
		if (layout.vendored) {
			for (const [name, { version, why }] of Object.entries(VENDORED[kind] ?? {})) {
				if (merged[name]) continue;
				merged[name] = version;
				overrides.push({ name, to: version, why });
			}
		}

		for (const [name, { why }] of Object.entries(FLOORS[kind] ?? {})) {
			if (!merged[name]) {
				merged[name] = installable(name);
				overrides.push({ name, to: merged[name], why });
				continue;
			}
			if (compare(merged[name], name) === "below") {
				overrides.push({
					name,
					to: merged[name],
					why: `below ${floorOf(name)}, which this kit needs: ${why}`,
					conflict: true,
				});
			}
		}

		return merged;
	};

	const scripts: Record<string, string> = {
		...(base.scripts as Record<string, string> | undefined),
		...(layout.vendored ? {} : BUILD_SCRIPTS),
	};

	// An ejected project drops @waniwani/kit, whose runtime is vendored in as
	// source. A build keeps it: the generated files import it by name.
	const appDeclared: Record<string, string> = { ...appPackageJson?.dependencies };
	const { "@waniwani/kit": runtimeDep, ...rest } = appDeclared;
	const appDependencies = layout.vendored ? rest : appDeclared;

	// A workspace protocol resolves only inside this monorepo, and the output is
	// meant to install anywhere. Fall back to the version of the CLI producing it.
	if (appDependencies["@waniwani/kit"]?.startsWith("workspace:")) {
		appDependencies["@waniwani/kit"] = `^${PACKAGE_VERSION}`;
		overrides.push({
			name: "@waniwani/kit",
			from: runtimeDep,
			to: `^${PACKAGE_VERSION}`,
			why: "a workspace dependency does not resolve outside this repo",
		});
	}

	const name = appPackageJson?.name ?? basename(app.root);

	return {
		packageJson: {
			...base,
			// A build's package.json describes `.waniwani/`, which is not the app.
			name: layout.vendored ? name : `${name}-build`,
			version: appPackageJson?.version ?? base.version,
			description: undefined,
			private: true,
			type: "module",
			scripts,
			dependencies: apply("dependencies", appDependencies),
			devDependencies: apply("devDependencies", appPackageJson?.devDependencies ?? {}),
		},
		overrides,
	};
}

/**
 * The files under `lockfile/`, so the image installs the versions the app's
 * lockfile names. Empty when the app has no lockfile of its own, and when its
 * manifest needs files the image does not have at install time: workspace
 * packages, or patches. The Dockerfile then installs the generated package.json.
 *
 * Scripts are left out, because a `prepare` or `postinstall` of the repo's would
 * run in an image that holds nothing but these two files.
 */
function lockedInstall(
	app: App,
	appPackageJson: PackageManifest | undefined,
): Array<{ file: string; contents: string }> {
	const lockfile = LOCKFILES.find((file) => existsSync(join(app.root, file)));
	if (!lockfile || !appPackageJson) return [];

	const { scripts: _scripts, ...manifest } = appPackageJson;
	if (manifest.workspaces || manifest.patchedDependencies) return [];
	const versions = Object.values({ ...manifest.dependencies, ...manifest.devDependencies });
	if (versions.some((version) => /^(workspace|file|link):/.test(version))) return [];

	return [
		{
			file: `${LOCKFILE_DIR}/package.json`,
			contents: `${JSON.stringify(manifest, null, 2)}\n`,
		},
		{
			file: `${LOCKFILE_DIR}/${lockfile}`,
			contents: readFileSync(join(app.root, lockfile), "utf-8"),
		},
	];
}

/**
 * What the previous build recorded. A tree from a kit that built on the
 * distribution template recorded it in `.template.json`, which is read once so
 * this build removes that template's files.
 */
function readProvenance(root: string): Provenance | null {
	for (const file of [PROVENANCE, ".template.json"]) {
		const path = join(root, file);
		if (!existsSync(path)) continue;
		try {
			return JSON.parse(readFileSync(path, "utf-8")) as Provenance;
		} catch {
			// A corrupt provenance file costs a stale file or two, not a build.
			return null;
		}
	}
	return null;
}

/**
 * Keep the build's two output directories out of the app repo, the way `.next/`
 * is kept out. `.waniwani/` is the generated project; `.vercel/` is where the
 * Build Output tree is staged for Vercel to read, alongside the CLI's own
 * project link, which is equally not the repo's business.
 */
function ignoreBuildOutput(appRoot: string): void {
	const file = join(appRoot, ".gitignore");
	const existing = existsSync(file) ? readFileSync(file, "utf-8") : "";
	const listed = new Set(
		existing.split("\n").map((line) => line.trim().replace(/^\//, "").replace(/\/$/, "")),
	);
	const missing = [".waniwani/", ".vercel"].filter(
		(entry) => !listed.has(entry.replace(/\/$/, "")),
	);
	if (missing.length === 0) return;
	const prefix = existing && !existing.endsWith("\n") ? "\n" : "";
	writeFileSync(file, `${existing}${prefix}${missing.map((entry) => `${entry}\n`).join("")}`);
}

// ----------------------------------------------------------------- generation

/**
 * Project files that already exist in `outDir`, so eject never clobbers. Files
 * the app may own (`PRESERVE`, and `.gitignore`, which is merged) are not clashes.
 */
export function existingPlumbing(outDir: string): string[] {
	const fromProject = projectFiles()
		.map(({ to }) => to)
		.filter((file) => !PRESERVE.includes(file) && file !== ".gitignore");
	return [...new Set([...fromProject, ...GENERATED])].filter((file) =>
		existsSync(join(outDir, file)),
	);
}

/**
 * @param app the scanned app
 * @param options.layout `"build"` (default) or `"eject"`
 * @param options.outDir defaults to `<app>/.waniwani` for build, `<app>` for eject
 */
export function generate(
	app: App,
	{ layout: layoutName = "build", outDir }: { layout?: LayoutName; outDir?: string } = {},
): GenerateResult {
	const layout = LAYOUTS[layoutName];
	const root = outDir ?? (layoutName === "build" ? join(app.root, ".waniwani") : app.root);
	const written: string[] = [];
	const emit = (file: string, contents: string) => {
		write(join(root, file), contents);
		written.push(file);
	};

	mkdirSync(root, { recursive: true });

	// A build depends on the published package like any other dependency.
	// Ejecting vendors it as readable source instead, which is what leaves the
	// result with no Waniwani in it.
	const vendored = layout.vendored;
	const dir = `./${basename(layout.runtimeDir)}`;
	// Relative specifiers carry the extension ESM resolution needs; the package
	// is reached through its own exports map.
	const runtime: Runtime = vendored
		? { server: `${dir}/server.js`, index: `${dir}/index.js`, web: `${dir}/web.js`, vendored }
		: {
				server: "@waniwani/kit/server",
				index: "@waniwani/kit",
				web: "@waniwani/kit/web",
				vendored,
			};

	if (vendored) {
		const runtimeOut = join(root, layout.runtimeDir);
		rmSync(runtimeOut, { recursive: true, force: true });
		cpSync(RUNTIME_SRC, runtimeOut, { recursive: true });
		written.push(`${layout.runtimeDir}/`);
	}

	// The app's source moves under `src/app/` in both layouts. Ejecting in place
	// is therefore a move rather than a copy: the originals go once the copy is
	// on disk, so the repo keeps one copy of every file rather than two.
	const appOut = join(root, layout.appDir);
	removeStale(appOut, copyAppSource(app.root, appOut));
	const moved = root === app.root ? removeAppSource(app.root) : [];

	const previous = readProvenance(root);
	const fromProject = copyProject(root, layout, layoutName);

	// Only an ejected tree needs rewriting: a build reaches the runtime by
	// package name, which resolves without help.
	if (vendored) {
		rewriteTree(appOut, root, layout.runtimeDir);
		for (const file of ["src/server.ts", "vite.config.ts"]) {
			const path = join(root, file);
			if (!existsSync(path)) continue;
			const contents = readFileSync(path, "utf-8");
			const rewritten = rewriteRuntimeImports(contents, path, root, layout.runtimeDir);
			if (rewritten !== contents) writeFileSync(path, rewritten);
		}
	}

	const appPackageJsonPath = join(app.root, "package.json");
	const appPackageJson = existsSync(appPackageJsonPath)
		? (JSON.parse(readFileSync(appPackageJsonPath, "utf-8")) as PackageManifest)
		: undefined;

	const locked = layoutName === "build" ? lockedInstall(app, appPackageJson) : [];
	for (const { file, contents } of locked) emit(file, contents);
	const lockedFiles = locked.map(({ file }) => file);

	// `.waniwani/` is not wiped between builds (`node_modules/` and `dist/` live
	// there), so a file a previous build wrote and this one does not would sit
	// in the output forever. Ejecting is left alone: that is a real repo, and git
	// tracks deletions.
	const views = app.widgets.map((widget) => `src/views/${widget.name}.tsx`);
	if (layoutName === "build") {
		const current = new Set([...fromProject, ...GENERATED, ...lockedFiles, ...views]);
		for (const file of [...(previous?.files ?? []), ...(previous?.views ?? []), ".template.json"]) {
			if (current.has(file)) continue;
			rmSync(join(root, file), { force: true });
		}
	}

	emit(
		"src/waniwani.ts",
		generateServerApp(app, layout, {
			runtime,
			styleDomains: projectStyleDomains(),
			version: appPackageJson?.version,
		}),
	);
	for (const widget of app.widgets) {
		emit(`src/views/${widget.name}.tsx`, generateWidgetShim(widget, layout, runtime));
	}

	const { packageJson, overrides } = generatePackageJson(app, appPackageJson, layout);
	emit("tsconfig.json", `${JSON.stringify(generateTsconfig(), null, 2)}\n`);
	emit("package.json", `${JSON.stringify(packageJson, null, 2)}\n`);
	// Only adjust a config this build placed. When an ejected repo keeps its
	// own, the app's scoping decisions are the app's to make.
	if (fromProject.includes("biome.json")) {
		emit("biome.json", `${JSON.stringify(generateBiome(layout), null, 2)}\n`);
	}

	// Which kit wrote this tree, against which SDK, and which files: the last is
	// what lets the next build clean up after itself.
	emit(
		PROVENANCE,
		`${JSON.stringify(
			{
				kit: PACKAGE_VERSION,
				peers: Object.fromEntries(
					Object.entries(FLOORS).flatMap(([kind, group]) =>
						Object.keys(group).map((name) => [name, packageJson[kind as DependencyField]?.[name]]),
					),
				),
				files: [...new Set([...fromProject, ...GENERATED, ...lockedFiles])].filter(
					(file) => file === PROVENANCE || existsSync(join(root, file)),
				),
				views,
			},
			null,
			2,
		)}\n`,
	);

	if (layoutName === "build") {
		// A .gitignore inside the output would stop `vercel deploy` uploading
		// anything, so the ignore goes in the app repo instead.
		ignoreBuildOutput(app.root);
	}

	return { outDir: root, written, overrides, fromProject, moved };
}

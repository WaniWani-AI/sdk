/**
 * The Vite plugin that bundles a kit app's widgets: one entry per file in
 * `src/views/`, each a self-mounting widget the generator writes, all of them
 * built into `dist/assets/` with a manifest the server reads to link each
 * widget's HTML to its bundle.
 *
 * A widget runs in the host's frame, on the host's origin, so nothing in its
 * bundle may load from a root-relative URL. JavaScript chunks resolve against
 * the server URL the widget's HTML sets at runtime; CSS references resolve
 * against the stylesheet's own URL, which is already on the server.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { types as BabelTypes, PluginObj } from "@babel/core";
import type { Plugin } from "vite";

/** The widget runtime next to this file: the published package's, or an ejected copy. */
const WEB_RUNTIME = fileURLToPath(new URL("./web.js", import.meta.url));

/**
 * Where a rewritten `data-llm` imports `DataLLM` from. By package name, as the
 * app's own widget code imports the kit, so the bundle resolves it the same
 * way. An ejected project vendors the runtime under `src/_runtime/` and has no
 * package to name, so it gets the vendored file's path.
 */
const DATA_LLM_SOURCE =
	basename(dirname(WEB_RUNTIME)) === "_runtime" ? WEB_RUNTIME : "@waniwani/kit/web";

/**
 * Where `skybridge/web` resolves in a widget bundle: the kit's compatibility
 * module, so widget code and SDK adapters written against it share the kit's
 * runtime. See `./web/skybridge.ts`.
 */
const SKYBRIDGE_WEB = fileURLToPath(new URL("./web/skybridge.js", import.meta.url));

const VIRTUAL_PREFIX = "/_waniwani/view/";
const VIRTUAL_MODULE_PREFIX = "\0waniwani:view:";

/**
 * `src/views/<name>.tsx` and `src/views/<name>/index.tsx`, by widget name.
 * `hasViews` in `./build.ts` answers the same question for the build.
 */
export function discoverViews(dir: string): Map<string, string> {
	const views = new Map<string, string>();
	if (!existsSync(dir)) return views;
	for (const entry of readdirSync(dir).sort()) {
		const path = join(dir, entry);
		if (statSync(path).isDirectory()) {
			const index = ["index.tsx", "index.jsx"].map((file) => join(path, file)).find(existsSync);
			if (index) views.set(entry, index);
			continue;
		}
		const match = /^(.+)\.(tsx|jsx)$/.exec(entry);
		if (match?.[1] && match[1] !== "index") views.set(match[1], path);
	}
	return views;
}

/**
 * `<div data-llm="Plan picker">…</div>` becomes
 * `<DataLLM content="Plan picker"><div>…</div></DataLLM>`, with `DataLLM`
 * imported when the file does not import it already.
 */
function dataLlmPlugin(
	t: typeof BabelTypes,
	source: string,
): PluginObj<{ has: boolean; needs: boolean }> {
	return {
		name: "waniwani-data-llm",
		visitor: {
			Program: {
				enter(path, state) {
					// A file that imports `DataLLM` itself, from wherever, keeps its import.
					state.has = path.scope.hasBinding("DataLLM");
					state.needs = false;
				},
				exit(path, state) {
					if (state.needs && !state.has) {
						path.node.body.unshift(
							t.importDeclaration(
								[t.importSpecifier(t.identifier("DataLLM"), t.identifier("DataLLM"))],
								t.stringLiteral(source),
							),
						);
					}
				},
			},
			JSXElement(path, state) {
				const opening = path.node.openingElement;
				const index = opening.attributes.findIndex(
					(attribute) =>
						t.isJSXAttribute(attribute) && t.isJSXIdentifier(attribute.name, { name: "data-llm" }),
				);
				if (index === -1) return;
				const attribute = opening.attributes[index] as BabelTypes.JSXAttribute;
				let content: BabelTypes.Expression | BabelTypes.StringLiteral;
				if (t.isStringLiteral(attribute.value)) {
					content = attribute.value;
				} else if (
					t.isJSXExpressionContainer(attribute.value) &&
					!t.isJSXEmptyExpression(attribute.value.expression)
				) {
					content = attribute.value.expression;
				} else {
					return;
				}
				const element = t.jsxElement(
					t.jsxOpeningElement(
						opening.name,
						opening.attributes.filter((_, i) => i !== index),
						opening.selfClosing,
					),
					path.node.closingElement,
					path.node.children,
					path.node.selfClosing,
				);
				state.needs = true;
				path.replaceWith(
					t.jsxElement(
						t.jsxOpeningElement(t.jsxIdentifier("DataLLM"), [
							t.jsxAttribute(
								t.jsxIdentifier("content"),
								t.isStringLiteral(content) ? content : t.jsxExpressionContainer(content),
							),
						]),
						t.jsxClosingElement(t.jsxIdentifier("DataLLM")),
						[element],
						false,
					),
				);
			},
		},
	};
}

async function transformDataLlm(code: string, id: string) {
	if (!/\.(jsx|tsx)$/.test(id) || id.includes("node_modules")) return null;
	// The runtime's own files, which an ejected project keeps under `src/`.
	if (id.startsWith(dirname(WEB_RUNTIME))) return null;
	if (!code.includes("data-llm")) return null;
	const { types, transformSync } = await import("@babel/core");
	const result = transformSync(code, {
		plugins: [dataLlmPlugin(types, DATA_LLM_SOURCE)],
		parserOpts: { plugins: ["jsx", "typescript"] },
		filename: id,
		sourceFileName: id,
		babelrc: false,
		configFile: false,
	});
	return result?.code ? { code: result.code, map: result.map ?? null } : null;
}

export function waniwani(options: { viewsDir?: string } = {}): Plugin {
	const viewsDir = options.viewsDir ?? "src/views";
	let views = new Map<string, string>();

	return {
		name: "waniwani",
		enforce: "pre",
		config(config) {
			const root = config.root || process.cwd();
			const dir = isAbsolute(viewsDir) ? viewsDir : resolve(root, viewsDir);
			views = discoverViews(dir);
			return {
				base: "/assets",
				resolve: {
					// One React for the whole bundle, whichever copy a dependency resolves.
					dedupe: ["react", "react-dom"],
					alias: [{ find: /^skybridge\/web$/, replacement: SKYBRIDGE_WEB }],
				},
				build: {
					outDir: "dist/assets",
					emptyOutDir: true,
					manifest: true,
					minify: true,
					// One stylesheet for every widget, which the server links by name.
					cssCodeSplit: false,
					rollupOptions: { input: Object.fromEntries(views) },
				},
				// Pre-bundled at startup: a re-optimization later asks the page for a
				// full reload, which a widget inside a host's frame cannot do.
				optimizeDeps: {
					entries: [`${dir}/*.{tsx,jsx}`, `${dir}/*/index.{tsx,jsx}`],
					include: ["react", "react-dom/client", "react/jsx-runtime"],
				},
				experimental: {
					renderBuiltUrl: (filename, { hostType }) =>
						hostType === "js"
							? { runtime: `window.skybridge.serverUrl + "/assets/${filename}"` }
							: { relative: true },
				},
			};
		},
		resolveId(id) {
			if (!id.startsWith(VIRTUAL_PREFIX)) return null;
			const name = id.slice(VIRTUAL_PREFIX.length);
			return views.has(name) ? `${VIRTUAL_MODULE_PREFIX}${name}` : null;
		},
		load(id) {
			if (!id.startsWith(VIRTUAL_MODULE_PREFIX)) return null;
			const file = views.get(id.slice(VIRTUAL_MODULE_PREFIX.length));
			return file ? `import ${JSON.stringify(file.replace(/\\/g, "/"))};` : null;
		},
		transform(code, id) {
			return transformDataLlm(code, id);
		},
		configureServer(server) {
			const root = server.config.root || process.cwd();
			const dir = isAbsolute(viewsDir) ? viewsDir : resolve(root, viewsDir);
			server.watcher.add(dir);
			const rescan = () => {
				views = discoverViews(dir);
			};
			server.watcher.on("add", rescan);
			server.watcher.on("unlink", rescan);
		},
	};
}

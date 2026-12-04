import { createRequire } from "node:module";
import { defineConfig } from "tsup";

// `decode-named-character-reference` picks `index.dom.js` under the browser
// condition, and that file runs `document.createElement` at module load, so any
// SSR import of the chat entry throws. Node's resolver never applies `browser`,
// so this hands back the isomorphic `index.js`.
const nodeRequire = createRequire(import.meta.url);

const isomorphicEntityDecoder = nodeRequire.resolve(
	"decode-named-character-reference",
);

// The chat reports its own version in timing telemetry, so it is read from
// package.json rather than restated in a source constant that would drift.
const chatVersion: Record<string, string> = {
	__WANIWANI_CHAT_VERSION__: JSON.stringify(
		(nodeRequire("./package.json") as { version: string }).version,
	),
};

export default defineConfig([
	// React components. platform "browser" keeps nanoid and streamdown → unified → vfile off their Node entries, which leak bare crypto/path/process/url imports.
	// `@waniwani/core` is a private workspace package, so the code and the
	// types are both inlined here.
	{
		entry: { index: "src/index.ts" },
		format: ["esm"],
		target: "es2022",
		platform: "browser",
		dts: true,
		clean: true,
		shims: false,
		splitting: true,
		sourcemap: true,
		minify: true,
		outDir: "dist",
		external: ["react", "react-dom", "@ai-sdk/react", "ai"],
		noExternal: ["@waniwani/core"],
		banner: {
			js: '"use client";',
		},
		define: chatVersion,
		esbuildOptions(options) {
			options.alias = {
				...options.alias,
				"decode-named-character-reference": isomorphicEntityDecoder,
				// Same join as embed.js, so dependencies render the same classes.
				"tailwind-merge": "./src/embed/shims/tailwind-merge.ts",
			};
		},
	},
	// Chat embed (self-contained IIFE for any website)
	{
		entry: { embed: "src/embed/embed.ts" },
		format: ["iife"],
		globalName: "WaniWaniChatEmbed",
		target: "es2020",
		dts: false,
		clean: false,
		splitting: false,
		sourcemap: false,
		minify: true,
		outDir: "dist",
		noExternal: [/.*/], // bundle everything including React
		outExtension() {
			return { js: ".js" };
		},
		platform: "browser",
		define: {
			"process.env.NODE_ENV": '"production"',
			...chatVersion,
		},
		esbuildOptions(options) {
			// Lighter alternatives for the embed IIFE bundle.
			// The full deps are used in the ESM build (Next.js apps) where
			// they're external / tree-shaken by the host bundler. For the
			// self-contained IIFE we swap heavy deps with minimal shims.
			options.alias = {
				...options.alias,
				// Node built-in → browser Web Crypto API
				crypto: "./src/embed/shims/crypto.ts",
				// Shiki (8 MB of syntax grammars) → no-op code plugin
				"@streamdown/code": "./src/embed/shims/streamdown-code.ts",
				// CJK line-break plugin → no-op
				"@streamdown/cjk": "./src/embed/shims/streamdown-cjk.ts",
				// Same join as the React build (see src/lib/utils.ts)
				"tailwind-merge": "./src/embed/shims/tailwind-merge.ts",
				// rehype-raw pulls in parse5 HTML parser (~100 KB) → passthrough
				"rehype-raw": "./src/embed/shims/rehype-raw.ts",
				// zod (~200 KB) → passthrough shim (schemas only validated server-side)
				zod: "./src/embed/shims/zod.ts",
				"zod/v4": "./src/embed/shims/zod.ts",
				"zod/v3": "./src/embed/shims/zod.ts",
				"zod/v4/core": "./src/embed/shims/zod.ts",
			};
		},
	},
]);

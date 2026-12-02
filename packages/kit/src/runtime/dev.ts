/**
 * Development only: the widget bundles come from a Vite server running inside
 * the app's own Express server, on the same port, with hot reload over the same
 * HTTP server. Mounted at the root so Vite answers `/@vite/client`,
 * `/assets/@react-refresh` and `/_waniwani/view/<name>`.
 */

import type http from "node:http";
import path from "node:path";
import cors from "cors";
import express, { type Router } from "express";

const ASSET_STRING =
	/(?<!\bfrom\s)(?<!https?:\/\/)(["'`])(\/[^"'`]+\.(svg|png|jpeg|jpg|gif|webp|mp3|mp4|woff|woff2|ttf|eot))\1/g;
const CSS_REQUEST = /\.(css|less|sass|scss|styl|stylus|pcss|postcss|sss)(?:$|\?)/;

/**
 * A widget runs in the host's frame, on the host's origin, so a root-relative
 * asset path in its source would load from the host. In development each one
 * is rewritten to read the server's URL at runtime. The production build does
 * the same through Vite's `renderBuiltUrl`.
 */
function assetBaseUrl() {
	return {
		name: "waniwani:asset-base-url",
		transform(code: string, id: string) {
			if (!code || CSS_REQUEST.test(id)) return null;
			const transformed = code.replace(
				ASSET_STRING,
				(_match, _quote, assetPath: string) =>
					`(window.skybridge?.serverUrl ?? "") + "${assetPath}"`,
			);
			return transformed === code ? null : { code: transformed, map: null };
		},
	};
}

export async function widgetsDevServer(httpServer: http.Server): Promise<Router> {
	const router = express.Router();
	const { createServer, loadConfigFromFile } = await import("vite");
	const root = process.cwd();
	// The module runner loads the config in memory. The default loader writes a
	// bundled copy under node_modules/.vite-temp, and `tsx watch` restarts the
	// server whenever that file appears or goes.
	const loaded = await loadConfigFromFile(
		{ command: "serve", mode: "development" },
		path.join(root, "vite.config.ts"),
		root,
		undefined,
		undefined,
		"runner",
	);
	const { build, preview, plugins = [], server, ...config } = loaded?.config ?? {};
	const vite = await createServer({
		...config,
		configFile: false,
		appType: "custom",
		server: {
			...server,
			allowedHosts: true,
			middlewareMode: true,
			hmr: { server: httpServer },
		},
		root,
		plugins: [...plugins, assetBaseUrl()],
	});
	router.use(cors());
	router.use("/", vite.middlewares);
	return router;
}

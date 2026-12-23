/**
 * The MCP server every kit app runs: the MCP SDK's `McpServer`, widget
 * resources in the MCP Apps format, and the Express app that serves `/mcp`, the
 * widget bundles and the app's own endpoints.
 *
 * Each widget is a tool with a `ui://` resource. The resource's HTML links to
 * the widget's bundle on this server, and its `_meta` carries the CSP the host
 * applies to the frame. Both are built per request, from the origin the request
 * came through, so one deployment answers correctly behind any proxy or tunnel.
 */

import { createHash, randomUUID } from "node:crypto";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import http from "node:http";
import { basename, dirname, join, resolve } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import cors from "cors";
import express, { type ErrorRequestHandler, type Express, type RequestHandler } from "express";
import { currentBundleModule, developmentHtml, productionHtml } from "./html.js";

// ---------------------------------------------------------------------- types

/** What a widget's view declares: its bundle name, and the host-facing frame settings. */
export type ViewConfig = {
	/** The bundle name: the widget's folder name, and its entry in `src/views/`. */
	component: string;
	description?: string;
	prefersBorder?: boolean;
	domain?: string;
	csp?: {
		connectDomains?: string[];
		resourceDomains?: string[];
		frameDomains?: string[];
		baseUriDomains?: string[];
		/** ChatGPT only: origins it opens without its safe-link dialog. */
		redirectDomains?: string[];
	};
	/** Merged last into the resource's `_meta`. */
	_meta?: Record<string, unknown>;
};

/** `registerTool`'s single-object form: the tool's name with its config. */
export type ToolConfig = {
	name: string;
	view?: ViewConfig;
	_meta?: Record<string, unknown>;
	inputSchema?: unknown;
	[key: string]: unknown;
};

// biome-ignore lint/suspicious/noExplicitAny: handlers are typed by their own schemas at the call site
type ToolHandler = (...args: any[]) => unknown;

/** The Vite manifest: one entry per bundle, keyed by source path. */
export type ViteManifest = Record<string, { file?: string; name?: string; isEntry?: boolean }>;

type ServerInfo = { name: string; title?: string; version: string };
type ServerOptions = { capabilities?: Record<string, unknown>; instructions?: string };

/** What `resources/list` and `resources/read` hand a handler about the HTTP request. */
type RequestExtra = {
	requestInfo?: { headers?: Record<string, string | string[] | undefined>; url?: URL };
};

// ------------------------------------------------------------------ manifest

/**
 * The manifest of the widget bundles, set by the Vercel bundle at build time.
 * Everywhere else it is read from `dist/assets/.vite/manifest.json`, which the
 * build writes next to the bundles.
 */
declare const __WANIWANI_VITE_MANIFEST__: ViteManifest | undefined;

let manifest: ViteManifest | null =
	typeof __WANIWANI_VITE_MANIFEST__ === "undefined" ? null : __WANIWANI_VITE_MANIFEST__;

const MANIFEST = join("assets", ".vite", "manifest.json");

/**
 * The folder of the project's compiled `server.js`, which `serve()` hands over
 * from the file itself. Unset when the server is built some other way.
 */
let serverDir: string | undefined;

/** Its real path, or the path as given when it does not exist. */
function real(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
}

/**
 * The build folder the server runs from: the compiled server's own folder
 * (`dir`), then the folder of the entry script node started (`entry` is
 * `process.argv[1]`, followed through a symlink), whichever has the widget
 * manifest beside it, else `dist/` under the working directory. A process
 * manager that starts the server through its own script, or from another
 * folder, still finds the widgets.
 */
function distDir(entry: string | undefined, cwd: string, dir = serverDir): string {
	const started = entry && resolve(cwd, entry);
	const candidates = [dir, started && dirname(started), started && dirname(real(started))];
	for (const candidate of candidates) {
		if (candidate && existsSync(join(candidate, MANIFEST))) return candidate;
	}
	return join(cwd, "dist");
}

/** The widget manifest the production server reads. */
export function manifestPath(entry: string | undefined, cwd: string, dir?: string): string {
	return join(distDir(entry, cwd, dir ?? serverDir), MANIFEST);
}

function readManifest(): ViteManifest {
	if (!manifest) {
		manifest = JSON.parse(
			readFileSync(manifestPath(process.argv[1], process.cwd()), "utf-8"),
		) as ViteManifest;
	}
	return manifest;
}

function viewFile(name: string): string {
	for (const entry of Object.values(readManifest())) {
		if (entry?.isEntry && entry.name === name && entry.file) return entry.file;
	}
	throw new Error(
		`Widget "${name}" not found in the Vite manifest. Did the build complete? Look for an entry named "${name}" in dist/assets/.vite/manifest.json.`,
	);
}

function styleFile(): string {
	return readManifest()["style.css"]?.file ?? "";
}

/** An entry's path under `/assets`: its name, then Vite's eight-character hash. */
const HASHED_ENTRY = /^\/assets\/(.+)-[\w-]{8}\.(js|css)$/;

/**
 * The current file for an entry URL from another build: the bundle of the same
 * widget, or the stylesheet. Undefined for any other path, for a widget this
 * build does not have, and for the current file itself.
 */
function currentEntry(path: string): string | undefined {
	const [, name, extension] = HASHED_ENTRY.exec(path) ?? [];
	if (!name) return undefined;
	let file: string;
	try {
		if (extension === "js") file = viewFile(name);
		else file = name === "style" ? styleFile() : "";
	} catch {
		return undefined;
	}
	return file && path !== `/${file}` ? basename(file) : undefined;
}

/**
 * A host can keep a widget's HTML past a deployment, and that page links the
 * bundle and stylesheet of the build it came from. Mounted after the static
 * files, this answers those URLs with the current build's. On Vercel the static
 * files are on the CDN and the function holds only the manifest, so the answer
 * points at the current file rather than carrying it. It changes with the next
 * deployment, so nothing may store it.
 */
const earlierEntries: RequestHandler = (req, res, next) => {
	const file = req.method === "GET" || req.method === "HEAD" ? currentEntry(req.path) : undefined;
	if (!file) return next();
	res.set("Cache-Control", "no-store");
	// Relative to the requested URL, so both hold under a proxy's path prefix.
	if (file.endsWith(".css")) return res.redirect(`./${file}`);
	res.type("text/javascript").send(currentBundleModule(file));
};

// ------------------------------------------------------------------- helpers

const isProduction = () => process.env.NODE_ENV === "production";

/** Drop the `?v=` cache key from a view URI. It is the only query this server adds. */
function stripQuery(uri: string): string {
	const index = uri.indexOf("?");
	return index === -1 ? uri : uri.slice(0, index);
}

/** `"/v1/"`, `"v1"`, `"/v1, /internal"` → `"/v1"`; empty or `"/"` → `""`. */
function normalizePrefix(raw: string | undefined): string {
	const trimmed = (raw?.split(",")[0]?.trim() ?? "").replace(/\/+$/, "");
	if (trimmed === "") return "";
	return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/**
 * This server's public origin: `x-forwarded-host`, then `host`, then the local
 * port. `Origin` names the caller's site, not this server, so it is not read.
 */
export function serverOrigin(header: (name: string) => string | undefined): string {
	const firstHop = (value: string | undefined) => value?.split(",")[0]?.trim();
	const forwardedHost = firstHop(header("x-forwarded-host"));
	if (forwardedHost) {
		return `${firstHop(header("x-forwarded-proto")) || "https"}://${forwardedHost}`;
	}
	const host = header("host");
	if (host) {
		const local = ["127.0.0.1:", "localhost:"].some((prefix) => host.startsWith(prefix));
		return `${local ? "http" : "https"}://${host}`;
	}
	return `http://localhost:${listenPort()}`;
}

/**
 * The port to listen on. `PORT` is what every host sets; `__PORT` is still read
 * so a container image that maps `__PORT` starts on the port it maps.
 */
export function listenPort(): number {
	return Number.parseInt(process.env.PORT || process.env.__PORT || "3000", 10);
}

/** Content blocks from whatever a handler returned: a string, one block, or a list. */
function normalizeContent(content: unknown): unknown[] {
	if (content === undefined) return [];
	if (typeof content === "string") return [{ type: "text", text: content }];
	return Array.isArray(content) ? content : [content];
}

/**
 * Deep merge for `_meta`, in place: arrays are united without duplicates, objects
 * merge key by key, and anything else from `source` replaces `target`. Keys keep
 * the order they first appeared in, which is the order a host reads them in.
 */
function mergeUnion(target: Record<string, unknown>, source: Record<string, unknown>) {
	for (const [key, value] of Object.entries(source)) {
		const current = target[key];
		if (Array.isArray(current) && Array.isArray(value)) {
			target[key] = [...new Set([...current, ...value])];
		} else if (isPlainObject(current) && isPlainObject(value)) {
			mergeUnion(current, value);
		} else if (value !== undefined) {
			target[key] = isPlainObject(value) ? mergeUnion({}, value) : value;
		}
	}
	return target;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * A tool output large enough to crowd the model's context is still sent, but
 * the operator hears about it.
 */
function warnOnLargeOutput(result: unknown, toolName: string): void {
	if (!isPlainObject(result)) return;
	const { _meta, ...visible } = result;
	let tokens = 0;
	try {
		tokens = Math.ceil(new TextEncoder().encode(JSON.stringify(visible) ?? "").length / 4);
	} catch {
		return;
	}
	if (tokens >= 5_000) {
		console.warn(
			`[waniwani] Tool "${toolName}" returned ${tokens} estimated model-visible tokens; this reaches the 5000-token warning threshold and may overload model context. Content and structured content are included in this estimate.`,
		);
	}
}

/**
 * The SDK `Server`'s handler maps. They are private in its types and present at
 * runtime; a version that renames them fails here, at startup, rather than on
 * the first request.
 */
function handlerMaps(server: Server) {
	const maps = server as unknown as {
		_requestHandlers?: unknown;
		_notificationHandlers?: unknown;
	};
	if (!(maps._requestHandlers instanceof Map) || !(maps._notificationHandlers instanceof Map)) {
		throw new Error(
			"Incompatible MCP SDK version: expected _requestHandlers and _notificationHandlers on Server",
		);
	}
	return {
		requestHandlers: maps._requestHandlers as Map<string, (...args: unknown[]) => Promise<unknown>>,
		notificationHandlers: maps._notificationHandlers as Map<string, unknown>,
	};
}

// -------------------------------------------------------------------- server

export class AppServer {
	/** The MCP SDK server the tools are registered on. */
	readonly mcp: McpServer;
	/** The Express app. `/mcp` and `/assets` are mounted on it by `run()`. */
	readonly express: Express;
	/** No kit server puts `/mcp` behind OAuth. `/docs` reads this. */
	readonly oauthEnabled = false;

	private readonly info: ServerInfo;
	private readonly options: ServerOptions;
	private readonly claimedViews = new Map<string, string>();
	private readonly viewMeta = new Map<string, (extra?: RequestExtra) => Record<string, unknown>>();
	/** A view URI without its `?v=` key, and the legacy URIs, to the URI it is registered under. */
	private readonly viewUriByPath = new Map<string, string>();
	private wrapped = false;

	/**
	 * `dir` is the compiled server's own folder: the build puts the widget
	 * manifest and bundles beside it.
	 */
	constructor(
		info: ServerInfo,
		options: ServerOptions,
		{ json, dir }: { json?: { limit?: string }; dir?: string } = {},
	) {
		if (dir) serverDir = dir;
		this.info = info;
		this.options = options;
		this.mcp = new McpServer(info, options);
		this.express = express();
		this.express.use(express.json(json));
	}

	use(path: string, ...handlers: RequestHandler[]): this;
	use(...handlers: RequestHandler[]): this;
	use(...args: unknown[]): this {
		(this.express.use as (...a: unknown[]) => unknown)(...args);
		return this;
	}

	/**
	 * Register a tool, and its widget when `view` is set. Every tool gets a
	 * `_meta` object, empty or not, and its result's `content` normalized; a
	 * widget's result also gets a fresh `viewUUID`, which the widget keys its
	 * saved state by.
	 */
	registerTool(config: ToolConfig, handler: ToolHandler): this {
		const { name, view, _meta, ...fields } = config;
		const toolMeta: Record<string, unknown> = { ..._meta };

		if (view) {
			const existing = this.claimedViews.get(view.component);
			if (existing) {
				throw new Error(
					`widget "${view.component}" is already used by tool "${existing}". Tool "${name}" cannot also reference it: each widget backs exactly one tool.`,
				);
			}
			this.claimedViews.set(view.component, name);
			const uri = this.registerView(name, view);
			toolMeta["ui/resourceUri"] = uri;
			toolMeta.ui = { ...(toolMeta.ui as Record<string, unknown> | undefined), resourceUri: uri };
		}

		const wrapped = async (args: unknown, extra: unknown) => {
			const result = (await handler(args, extra)) as Record<string, unknown>;
			warnOnLargeOutput(result, name);
			return {
				...result,
				content: normalizeContent(result.content),
				...(view && {
					_meta: {
						...(result._meta as Record<string, unknown> | undefined),
						viewUUID: randomUUID(),
					},
				}),
			};
		};

		// biome-ignore lint/suspicious/noExplicitAny: the SDK's overloads are keyed on the schema's type
		(this.mcp.registerTool as any)(
			name,
			{ ...fields, _meta: toolMeta },
			fields.inputSchema === undefined ? (extra: unknown) => wrapped({}, extra) : wrapped,
		);
		return this;
	}

	/** The widget's `ui://` resource. Returns the URI tools point at. */
	private registerView(name: string, view: ViewConfig): string {
		const uri = `ui://views/ext-apps/${view.component}.html${this.versionParam(view.component)}`;

		const meta = (extra?: RequestExtra) => {
			const { serverUrl, connectDomains, overrides } = this.requestContext(extra);
			const ui = mergeUnion(
				mergeUnion(
					{
						ui: {
							csp: {
								resourceDomains: [serverUrl],
								connectDomains,
								baseUriDomains: [serverUrl],
							},
							domain: serverUrl,
						},
					},
					{
						ui: {
							...(view.description && { description: view.description }),
							...(view.prefersBorder !== undefined && { prefersBorder: view.prefersBorder }),
							...(view.domain && { domain: view.domain }),
							csp: {
								...(view.csp?.resourceDomains && { resourceDomains: view.csp.resourceDomains }),
								...(view.csp?.connectDomains && { connectDomains: view.csp.connectDomains }),
								...(view.csp?.frameDomains && { frameDomains: view.csp.frameDomains }),
								...(view.csp?.baseUriDomains && { baseUriDomains: view.csp.baseUriDomains }),
							},
						},
					},
				),
				{ ui: overrides },
			);
			const base = {
				...ui,
				...(view.description && { "openai/widgetDescription": view.description }),
				...(view.csp?.redirectDomains && {
					"openai/widgetCSP": { redirect_domains: view.csp.redirectDomains },
				}),
			};
			return view._meta ? { ...base, ...view._meta } : base;
		};

		this.viewMeta.set(uri, meta);
		const path = stripQuery(uri);
		this.viewUriByPath.set(path, uri);
		// Legacy URI forms resolve to the same widget, so a conversation that
		// stored one still gets it.
		for (const legacy of [
			"ui://views/apps-sdk",
			"ui://widgets/apps-sdk",
			"ui://widgets/ext-apps",
		]) {
			this.viewUriByPath.set(`${legacy}/${view.component}.html`, uri);
		}

		this.mcp.registerResource(
			name,
			uri,
			{ description: view.description },
			async (resourceUri: URL, extra: RequestExtra) => {
				const { serverUrl, prefix } = this.requestContext(extra);
				const base = `${serverUrl}${prefix}`;
				const text = isProduction()
					? productionHtml({
							serverUrl: base,
							viewFile: viewFile(view.component),
							styleFile: styleFile(),
						})
					: developmentHtml({ serverUrl: base, viewName: view.component });
				return {
					contents: [
						{
							uri: resourceUri.href,
							mimeType: "text/html;profile=mcp-app",
							text,
							_meta: meta(extra),
						},
					],
				};
			},
		);
		return uri;
	}

	/**
	 * `?v=` and the first eight hex digits of a hash of the bundle and stylesheet
	 * names, so a host that caches resources by URI fetches a new build's HTML.
	 * None in development, where the bundle is served live.
	 */
	private versionParam(component: string): string {
		if (!isProduction()) return "";
		try {
			const hash = createHash("sha256")
				.update(viewFile(component))
				.update("\0")
				.update(styleFile())
				.digest("hex")
				.slice(0, 8);
			return `?v=${hash}`;
		} catch {
			return "";
		}
	}

	/**
	 * What a widget resource depends on in the request: this server's origin, the
	 * path prefix a proxy mounted it under, and the frame domain Claude expects.
	 */
	private requestContext(extra?: RequestExtra) {
		const headers = extra?.requestInfo?.headers ?? {};
		const header = (name: string) => {
			const value = headers[name];
			return Array.isArray(value) ? value[0] : value;
		};
		const serverUrl = serverOrigin(header);
		const connectDomains = [serverUrl];
		if (!isProduction()) {
			// Vite's HMR socket, on the same origin.
			const socket = new URL(serverUrl);
			socket.protocol = socket.protocol === "https:" ? "wss:" : "ws:";
			connectDomains.push(socket.origin);
		}
		let overrides: Record<string, unknown> = {};
		// Claude frames a widget on a per-server subdomain of claudemcpcontent.com,
		// derived from the server's URL.
		if ((header("user-agent") ?? "").toLowerCase() === "claude-user") {
			const pathname = extra?.requestInfo?.url?.pathname ?? "";
			const raw = `${serverUrl}${pathname}`;
			const url = raw.endsWith("/") ? raw.slice(0, -1) : raw;
			const hash = createHash("sha256").update(url).digest("hex").slice(0, 32);
			overrides = { domain: `${hash}.claudemcpcontent.com` };
		}
		return {
			serverUrl,
			prefix: normalizePrefix(header("x-forwarded-prefix")),
			connectDomains,
			overrides,
		};
	}

	/**
	 * Hosts read a widget's CSP from `resources/list` before they fetch it, so the
	 * listing carries the same `_meta` as the read. A read resolves by the URI's
	 * path, whatever `?v=` it carries, and answers with the URI it was asked for.
	 */
	private wrapResourceHandlers(): void {
		if (this.wrapped) return;
		this.wrapped = true;
		const { requestHandlers } = handlerMaps(this.mcp.server);

		const list = requestHandlers.get("resources/list");
		if (list) {
			requestHandlers.set("resources/list", async (request, extra) => {
				const result = (await list(request, extra)) as {
					resources: Array<{ uri: string; _meta?: Record<string, unknown> }>;
				};
				for (const resource of result.resources) {
					const meta = this.viewMeta.get(resource.uri);
					if (meta) resource._meta = { ...resource._meta, ...meta(extra as RequestExtra) };
				}
				return result;
			});
		}

		const read = requestHandlers.get("resources/read");
		if (read) {
			requestHandlers.set("resources/read", async (request, extra) => {
				const params = (request as { params: { uri?: unknown } }).params;
				const requested = params.uri;
				if (typeof requested !== "string") return read(request, extra);
				const canonical = this.viewUriByPath.get(stripQuery(requested));
				if (!canonical) return read(request, extra);
				params.uri = canonical;
				try {
					const result = (await read(request, extra)) as { contents?: Array<{ uri?: string }> };
					for (const content of result.contents ?? []) {
						if (
							typeof content.uri === "string" &&
							stripQuery(content.uri) === stripQuery(canonical)
						) {
							content.uri = requested;
						}
					}
					return result;
				} finally {
					params.uri = requested;
				}
			});
		}
	}

	/**
	 * The protocol allows one transport per server, and every request here gets
	 * a transport of its own. So each request gets a fresh SDK `Server` that
	 * shares this one's handlers: one set of registrations, wrapped once by
	 * `withWaniwani`, answering any number of concurrent requests.
	 */
	private async connect(transport: StreamableHTTPServerTransport): Promise<void> {
		this.wrapResourceHandlers();
		const { requestHandlers, notificationHandlers } = handlerMaps(this.mcp.server);
		const fresh = new Server(this.info, this.options);
		const target = fresh as unknown as Record<string, unknown>;
		target._requestHandlers = requestHandlers;
		target._notificationHandlers = notificationHandlers;
		await fresh.connect(transport);
	}

	/** Answer `POST /mcp` statelessly, with a JSON body rather than an event stream. */
	private mcpHandler(): RequestHandler {
		return async (req, res, next) => {
			if (req.method !== "POST") {
				res.writeHead(405).end(
					JSON.stringify({
						jsonrpc: "2.0",
						error: { code: -32000, message: "Method not allowed." },
						id: null,
					}),
				);
				return;
			}
			try {
				const transport = new StreamableHTTPServerTransport({
					sessionIdGenerator: undefined,
					enableJsonResponse: true,
				});
				res.on("close", () => {
					transport.close();
				});
				await this.connect(transport);
				// Express strips the mount path; the SDK builds `requestInfo.url` from it.
				req.url = req.originalUrl;
				await transport.handleRequest(req, res, req.body);
			} catch (error) {
				next(error);
			}
		};
	}

	/**
	 * Mount the widget bundles, `/mcp` and its error handler, then serve. On
	 * Vercel it returns the Express app for the function to call; elsewhere it
	 * listens on `PORT` and shuts down cleanly on SIGTERM and SIGINT.
	 */
	async run(): Promise<Express | undefined> {
		this.wrapResourceHandlers();
		const httpServer = http.createServer();

		if (process.env.NODE_ENV !== "production") {
			const { widgetsDevServer } = await import("./dev.js");
			this.express.use(await widgetsDevServer(httpServer));
		} else {
			this.express.use("/assets", cors());
			const assets = join(distDir(process.argv[1], process.cwd()), "assets");
			this.express.use("/assets", express.static(assets));
			this.express.use("/assets", earlierEntries);
		}
		this.express.use("/mcp", this.mcpHandler());
		const onError: ErrorRequestHandler = (error, _req, res, _next) => {
			console.error("Error handling MCP request:", error);
			if (!res.headersSent) {
				res.status(500).json({
					jsonrpc: "2.0",
					error: { code: -32603, message: "Internal server error" },
					id: null,
				});
			}
		};
		this.express.use("/mcp", onError);

		if (process.env.VERCEL === "1") return this.express;

		httpServer.on("request", this.express);
		const port = listenPort();
		await new Promise<void>((resolve, reject) => {
			httpServer.on("error", (error) => {
				console.error("Failed to start server:", error);
				reject(error);
			});
			httpServer.listen(port, () => resolve());
		});
		const shutdown = () => {
			process.off("SIGTERM", shutdown);
			process.off("SIGINT", shutdown);
			httpServer.close(() => process.exit(0));
			setTimeout(() => process.exit(0), 3000).unref();
		};
		process.on("SIGTERM", shutdown);
		process.on("SIGINT", shutdown);
		return undefined;
	}
}

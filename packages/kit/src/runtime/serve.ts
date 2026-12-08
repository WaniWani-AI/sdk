/**
 * Build the app's server and serve it: the `search` tool, the app's own
 * registrations, the optional `/agent/v1` route, tracking on every tool, then
 * `/mcp`.
 *
 * The generated `src/server.ts` is one call to this, so a fix here reaches every
 * app with a kit release.
 */

import { withWaniwani } from "@waniwani/sdk/mcp";
import type { RequestHandler } from "express";
import type { SearchOptions, TrackingOptions } from "../index.js";
import { AppServer, listenPort } from "./app-server.js";
import { searchTool } from "./search.js";

/** What the generated `src/waniwani.ts` exports as `app`. */
export type AppDefinition = {
	/** MCP server name, e.g. `oney-split-payment`. */
	name: string;
	/** Shown to humans in connector UIs. */
	title?: string;
	/** The app's `package.json` version. */
	version: string;
	/** MCP `instructions`, handed to the host once in the initialize result. */
	instructions?: string;
	/** Tuning for the `search` tool, including turning it off. */
	search?: SearchOptions;
	/** Forwarded whole to `withWaniwani`. */
	tracking?: TrackingOptions;
};

type AgentAdapter = {
	agentRouter(options: {
		eveUrl: string;
		apiKey: string;
		publicKey: string;
		allowedOrigins: string[];
		title: string;
		mcpLoopbackUrl: string;
	}): RequestHandler;
};

// Only a self-hosted deployment installs the adapter, so the specifier is a
// variable to keep `tsc` from resolving it everywhere else.
const AGENT_ADAPTER = "@waniwani/agent-adapter/express";

function requireEnv(name: string): string {
	const value = process.env[name]?.trim();
	if (!value) throw new Error(`${name} is required when WANIWANI_AGENT_EVE_URL is set`);
	return value;
}

async function loadAgentAdapter(): Promise<AgentAdapter> {
	let loaded: unknown;
	try {
		loaded = await import(AGENT_ADAPTER);
	} catch (error) {
		throw new Error(
			"WANIWANI_AGENT_EVE_URL is set, so this server needs @waniwani/agent-adapter. " +
				"Install it with `bun add @waniwani/agent-adapter@0.1.0-beta.2`.",
			{ cause: error },
		);
	}
	const adapter = loaded as Partial<AgentAdapter> | null;
	if (typeof adapter?.agentRouter !== "function") {
		throw new Error("@waniwani/agent-adapter/express exports no agentRouter");
	}
	return adapter as AgentAdapter;
}

/**
 * `/agent/v1` beside `/mcp`: what the chat embed on the customer's own site
 * talks to, on a deployment that runs the agent runtime. It needs a host that
 * serves this whole app on a listening port.
 */
async function mountAgent(server: AppServer, app: AppDefinition): Promise<void> {
	const eveUrl = process.env.WANIWANI_AGENT_EVE_URL?.trim();
	if (!eveUrl) return;
	const { agentRouter } = await loadAgentAdapter();
	const allowedOrigins = requireEnv("WANIWANI_ALLOWED_ORIGINS")
		.split(",")
		.map((origin) => origin.trim())
		.filter(Boolean);
	if (allowedOrigins.length === 0) throw new Error("WANIWANI_ALLOWED_ORIGINS names no origin");
	server.use(
		"/agent/v1",
		agentRouter({
			eveUrl,
			apiKey: requireEnv("WANIWANI_API_KEY"),
			publicKey: requireEnv("WANIWANI_PUBLIC_KEY"),
			allowedOrigins,
			title: app.title ?? app.name,
			// The runtime reaches this process's own tools over `/mcp`.
			mcpLoopbackUrl: `http://127.0.0.1:${listenPort()}/mcp`,
		}),
	);
}

/**
 * @param options.dir the folder of the calling `server.js`, which the project
 * passes as `import.meta.dirname`: the widget manifest and bundles sit beside it
 */
export async function serve(
	app: AppDefinition,
	registerApp: (server: AppServer) => Promise<void>,
	{ dir }: { dir?: string } = {},
): Promise<unknown> {
	const server = new AppServer(
		{ name: app.name, title: app.title, version: app.version },
		{ capabilities: {}, instructions: app.instructions },
		// A turn on `/agent/v1` carries the conversation so far, past express's
		// 100kb default.
		{ json: { limit: "1mb" }, dir },
	);

	// The app cannot unregister a tool, so `enabled: false` is how it declines
	// this one: a deployment with no corpus, or another market's, is better off
	// without it.
	if (app.search?.enabled !== false) {
		const search = searchTool(app.search);
		server.registerTool(search.config, search.handler as (...args: unknown[]) => unknown);
	}

	await registerApp(server);
	await mountAgent(server, app);

	// Last: it wraps every handler already registered.
	await withWaniwani(server.mcp, app.tracking as Parameters<typeof withWaniwani>[1]);

	return server.run();
}

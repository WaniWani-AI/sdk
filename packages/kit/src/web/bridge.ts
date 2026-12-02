/**
 * The widget's connection to its host, over the MCP Apps protocol.
 *
 * One ext-apps `App` per page, connected to the parent frame on first use. It
 * keeps what the host has sent (the tool input, the tool result, the host
 * context) and hands React a store per value, each returning the same object
 * until the value really changes so `useSyncExternalStore` does not re-render
 * for nothing.
 */

import { App } from "@modelcontextprotocol/ext-apps";

export type Store<T> = { subscribe: (onChange: () => void) => () => void; getSnapshot: () => T };

/** Structural equality for the JSON values a host sends. */
export function same(a: unknown, b: unknown): boolean {
	if (a === b) return true;
	if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
	if (Array.isArray(a) !== Array.isArray(b)) return false;
	const keysA = Object.keys(a);
	const keysB = Object.keys(b);
	if (keysA.length !== keysB.length) return false;
	return keysA.every(
		(key) =>
			Object.hasOwn(b, key) &&
			same((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]),
	);
}

type Context = Record<string, unknown> & {
	toolInput: Record<string, unknown> | null;
	toolCancelled: unknown;
	toolResult: { structuredContent?: unknown; _meta?: Record<string, unknown> } | null;
	hostInfo: unknown;
};

export class Bridge {
	private static instance: Bridge | null = null;

	static get(): Bridge {
		Bridge.instance ??= new Bridge();
		return Bridge.instance;
	}

	readonly app: App;
	private context: Context = {
		toolInput: null,
		toolCancelled: null,
		toolResult: null,
		hostInfo: null,
	};
	private readonly listeners = new Map<string, Set<() => void>>();
	private readonly connected: Promise<void>;

	private constructor() {
		this.app = new App(
			// The name and version every deployed widget gives in its handshake.
			{ name: "skybridge-app", version: "0.0.1" },
			{ tools: { listChanged: true } },
		);
		// The widget registers no tools of its own, and says so when asked.
		this.app.onlisttools = async () => ({ tools: [] });
		this.app.ontoolinput = (params) => this.update({ toolInput: params.arguments ?? {} });
		this.app.ontoolinputpartial = (params) => this.update({ toolInput: params.arguments ?? {} });
		this.app.ontoolresult = (params) =>
			this.update({ toolResult: params as Context["toolResult"] });
		this.app.ontoolcancelled = (params) => this.update({ toolCancelled: params });
		this.app.onhostcontextchanged = (params) => this.update(params as Record<string, unknown>);
		this.connected = this.connect();
	}

	private async connect(): Promise<void> {
		try {
			await this.app.connect();
			this.update({
				...(this.app.getHostContext() as Record<string, unknown> | undefined),
				hostInfo: this.app.getHostVersion() ?? null,
			});
		} catch (error) {
			console.error(error);
		}
	}

	/** The connected app, once the handshake with the host is done. */
	async ready(): Promise<App> {
		await this.connected;
		return this.app;
	}

	subscribe(keys: string[]) {
		return (onChange: () => void) => {
			for (const key of keys) {
				const set = this.listeners.get(key) ?? new Set();
				set.add(onChange);
				this.listeners.set(key, set);
			}
			return () => {
				for (const key of keys) this.listeners.get(key)?.delete(onChange);
			};
		};
	}

	read<K extends string>(key: K): Context[K] {
		return this.context[key] as Context[K];
	}

	private update(values: Record<string, unknown>): void {
		this.context = { ...this.context, ...values };
		for (const key of Object.keys(values)) {
			for (const listener of this.listeners.get(key) ?? []) listener();
		}
	}

	/** A store over `keys`, reading `compute` of their values. */
	store<T>(keys: string[], compute: (context: Context) => T): Store<T> {
		let cached: T | undefined;
		return {
			subscribe: this.subscribe(keys),
			getSnapshot: () => {
				const next = compute(this.context);
				if (cached !== undefined && same(cached, next)) return cached;
				cached = next;
				return next;
			},
		};
	}

	stores() {
		return {
			theme: this.store(["theme"], ({ theme }) => (theme as string | undefined) ?? "light"),
			locale: this.store(["locale"], ({ locale }) => (locale as string | undefined) ?? "en-US"),
			safeArea: this.store(["safeAreaInsets"], ({ safeAreaInsets }) => ({
				insets: (safeAreaInsets as Record<string, number> | undefined) ?? {
					top: 0,
					right: 0,
					bottom: 0,
					left: 0,
				},
			})),
			displayMode: this.store(
				["displayMode"],
				({ displayMode }) => (displayMode as string | undefined) ?? "inline",
			),
			maxHeight: this.store(["containerDimensions"], ({ containerDimensions }) => {
				const dimensions = containerDimensions as Record<string, number> | undefined;
				return dimensions && "maxHeight" in dimensions ? dimensions.maxHeight : undefined;
			}),
			userAgent: this.store(
				["platform", "deviceCapabilities"],
				({ platform, deviceCapabilities }) => ({
					device: {
						type: platform === "web" ? "desktop" : ((platform as string | undefined) ?? "unknown"),
					},
					capabilities: {
						hover: true,
						touch: true,
						...(deviceCapabilities as Record<string, boolean> | undefined),
					},
				}),
			),
			toolInput: this.store(["toolInput"], ({ toolInput }) => toolInput ?? null),
			toolOutput: this.store(
				["toolResult"],
				({ toolResult }) => toolResult?.structuredContent ?? null,
			),
			toolResponseMetadata: this.store(
				["toolResult"],
				({ toolResult }) => toolResult?._meta ?? null,
			),
		};
	}
}

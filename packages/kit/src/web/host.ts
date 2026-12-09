/**
 * Every action a widget can ask of its host, routed to the right protocol.
 *
 * The MCP Apps bridge is always connected, and is where the tool input, the
 * result and the host context come from. ChatGPT also installs `window.openai`
 * in the frame; when it is there, the actions ChatGPT implements on it go
 * through it (follow-up messages, links, widget state, files, modals, closing),
 * and the rest through MCP Apps. Widget state outside ChatGPT is kept in
 * `localStorage`, keyed by the `viewUUID` the server puts on each result, and
 * reported to the model with `ui/update-model-context`.
 */

import { Bridge, type Store } from "./bridge.js";

const STORAGE_PREFIX = "ww:";
// The prefix kit 1.x saved widget state under. State saved there still reads
// back, and moves to STORAGE_PREFIX the next time the widget saves it.
const STORAGE_PREFIX_1X = "sb:";
const MAX_STORAGE_ENTRIES = 200;
/** A key hosts may add to widget state for the model's eyes only. Never handed to the widget. */
export const VIEW_CONTEXT_KEY = "__view_context";

/** Thrown when the host does not implement what the widget asked for. */
export class NotSupportedError extends Error {
	readonly method: string;
	readonly reason?: string;
	constructor(method: string, reason?: string) {
		super(`${method} is not supported in this runtime${reason ? `: ${reason}` : ""}`);
		this.method = method;
		this.reason = reason;
		this.name = "NotSupportedError";
	}
}

export type FileMetadata = { fileId: string; fileName?: string; mimeType?: string };
export type DisplayMode = "inline" | "pip" | "fullscreen" | "modal";
type WidgetState = Record<string, unknown> | null;
type OpenAiWidgetState = {
	modelContent?: unknown;
	privateContent?: unknown;
	imageIds?: string[];
	[key: string]: unknown;
};

/** The slice of ChatGPT's `window.openai` the widget uses. */
type OpenAi = {
	widgetState?: OpenAiWidgetState | null;
	view?: { mode: string; params?: unknown };
	requestClose: () => Promise<void>;
	sendFollowUpMessage: (options: { prompt: string; scrollToBottom?: boolean }) => Promise<void>;
	openExternal: (options: { href: string; [key: string]: unknown }) => void;
	setWidgetState: (state: OpenAiWidgetState) => Promise<void>;
	uploadFile: (file: File, options?: unknown) => Promise<FileMetadata>;
	getFileDownloadUrl: (file: { fileId: string }) => Promise<{ downloadUrl: string }>;
	selectFiles?: () => Promise<FileMetadata[]>;
	requestModal: (options: unknown) => void;
	setOpenInAppUrl: (options: { href: string }) => Promise<void>;
};

declare global {
	interface Window {
		openai?: OpenAi;
		/**
		 * Set by the widget's HTML before the bundle runs. Read it with
		 * `getServerUrl()` or `useServerUrl()`; a page opened outside the widget
		 * HTML has no such global.
		 */
		waniwani?: { hostType: "apps-sdk" | "mcp-app"; serverUrl: string };
	}
}

function isImage(mimeType: string | undefined): boolean {
	return mimeType?.startsWith("image/") ?? false;
}

function warnOnLargeState(value: unknown, source: string): void {
	let tokens = 0;
	try {
		tokens = Math.ceil(new TextEncoder().encode(JSON.stringify(value) ?? "").length / 4);
	} catch {
		return;
	}
	if (tokens >= 20_000) {
		console.warn(
			`[waniwani] ${source} is persisting ${tokens} estimated tokens in model-visible view state; this reaches the 20000-token warning threshold and may overload model context. Persisted view state and data-llm context are included in this estimate.`,
		);
	}
}

/** Exported for tests only: `@waniwani/kit/web` does not re-export it. */
export function findStorageKey(viewUUID: string): string | undefined {
	const suffix = `:${viewUUID}`;
	for (let i = 0; i < localStorage.length; i++) {
		const key = localStorage.key(i);
		if (
			(key?.startsWith(STORAGE_PREFIX) || key?.startsWith(STORAGE_PREFIX_1X)) &&
			key.endsWith(suffix)
		)
			return key;
	}
	return undefined;
}

/** Listeners on ChatGPT's `openai:set_globals` event, for the keys given. */
function openAiStore<T>(key: "view" | "widgetState", read: () => T): Store<T> {
	return {
		subscribe: (onChange) => {
			const handler = (event: Event) => {
				const globals = (event as CustomEvent<{ globals: Record<string, unknown> }>).detail
					?.globals;
				if (globals?.[key] !== undefined) onChange();
			};
			window.addEventListener("openai:set_globals", handler, { passive: true });
			return () => window.removeEventListener("openai:set_globals", handler);
		},
		getSnapshot: read,
	};
}

export class Host {
	private static instance: Host | null = null;

	static get(): Host {
		Host.instance ??= new Host();
		return Host.instance;
	}

	private readonly bridge = Bridge.get();
	private readonly openai: OpenAi | null;
	private viewState: WidgetState = null;
	private readonly viewStateListeners = new Set<() => void>();
	private viewUUID: string | null = null;
	private display: { mode: string; params?: unknown } = { mode: "inline" };
	private readonly displayListeners = new Set<() => void>();

	readonly stores: ReturnType<Bridge["stores"]> & {
		display: Store<{ mode: string; params?: unknown }>;
		viewState: Store<WidgetState>;
	};

	private constructor() {
		this.openai =
			typeof window !== "undefined" && window.openai !== undefined ? window.openai : null;
		const openai = this.openai;
		this.stores = {
			...this.bridge.stores(),
			display: openai
				? openAiStore("view", () => openai.view as { mode: string; params?: unknown })
				: {
						subscribe: (onChange) => {
							this.displayListeners.add(onChange);
							return () => this.displayListeners.delete(onChange);
						},
						getSnapshot: () => this.display,
					},
			viewState: openai
				? openAiStore(
						"widgetState",
						() => (openai.widgetState?.modelContent ?? null) as WidgetState,
					)
				: {
						subscribe: (onChange) => {
							this.viewStateListeners.add(onChange);
							return () => this.viewStateListeners.delete(onChange);
						},
						getSnapshot: () => this.viewState,
					},
		};
		// A result with a new view id is a new widget instance: restore its state.
		this.bridge.subscribe(["toolResult"])(() => {
			const viewUUID = this.bridge.read("toolResult")?._meta?.viewUUID;
			if (typeof viewUUID === "string" && viewUUID !== this.viewUUID) {
				this.viewUUID = viewUUID;
				this.restore(viewUUID);
			}
		});
	}

	callTool = async (name: string, args: Record<string, unknown> | null) => {
		const app = await this.bridge.ready();
		const response = await app.callServerTool({ name, arguments: args ?? undefined });
		return {
			content: response.content,
			structuredContent: response.structuredContent ?? {},
			isError: response.isError ?? false,
			meta: response._meta ?? {},
		};
	};

	requestDisplayMode = async (mode: DisplayMode) => {
		const app = await this.bridge.ready();
		return app.requestDisplayMode({ mode: mode as "inline" | "pip" | "fullscreen" });
	};

	requestClose = async () => {
		if (this.openai) await this.openai.requestClose();
		const app = await this.bridge.ready();
		await app.requestTeardown();
	};

	requestSize = async (size: { width?: number; height?: number }) => {
		const app = await this.bridge.ready();
		await app.sendSizeChanged(size);
	};

	sendFollowUpMessage = async (prompt: string, options?: { scrollToBottom?: boolean }) => {
		if (this.openai) {
			await this.openai.sendFollowUpMessage({ prompt, scrollToBottom: options?.scrollToBottom });
			return;
		}
		const app = await this.bridge.ready();
		await app.sendMessage({ role: "user", content: [{ type: "text", text: prompt }] });
	};

	openExternal = (href: string, options?: Record<string, unknown>) => {
		if (this.openai) {
			this.openai.openExternal({ href, ...options });
			return;
		}
		this.bridge
			.ready()
			.then((app) => app.openLink({ url: href }))
			.catch((error) => console.error("Failed to open external link:", error));
	};

	download = async (params: Parameters<Bridge["app"]["downloadFile"]>[0]) => {
		const app = await this.bridge.ready();
		if (!app.getHostCapabilities()?.downloadFile) {
			console.error("[waniwani] download: host does not support ui/download-file");
			return { isError: true };
		}
		return app.downloadFile(params);
	};

	setViewState = async (next: WidgetState | ((previous: WidgetState) => WidgetState)) => {
		if (this.openai) {
			const modelContent =
				typeof next === "function"
					? next((this.openai.widgetState?.modelContent ?? null) as WidgetState)
					: next;
			warnOnLargeState(modelContent, "setWidgetState");
			await this.openai.setWidgetState({
				privateContent: {},
				...this.openai.widgetState,
				modelContent,
			});
			return;
		}
		const state = typeof next === "function" ? next(this.viewState) : next;
		warnOnLargeState(state, "setViewState");
		// Local first, so a second call in the same tick sees this one.
		this.viewState = state;
		for (const listener of this.viewStateListeners) listener();
		this.persist(state);
		try {
			const app = await this.bridge.ready();
			await app.updateModelContext({
				structuredContent: state as Record<string, unknown>,
				content: [{ type: "text", text: JSON.stringify(state) }],
			});
		} catch (error) {
			console.error("Failed to update view state in MCP App.", error);
		}
	};

	uploadFile = async (file: File, options?: unknown) => {
		if (!this.openai) throw new NotSupportedError("uploadFile");
		const metadata = await this.openai.uploadFile(file, options);
		if (isImage(metadata.mimeType ?? file.type)) await this.trackFileIds(metadata.fileId);
		return metadata;
	};

	getFileDownloadUrl = (file: { fileId: string }) => {
		if (!this.openai) return Promise.reject(new NotSupportedError("getFileDownloadUrl"));
		return this.openai.getFileDownloadUrl(file);
	};

	selectFiles = async () => {
		if (!this.openai) throw new NotSupportedError("selectFiles");
		if (!this.openai.selectFiles) {
			throw new Error("selectFiles is not supported by the current host version.");
		}
		const files = await this.openai.selectFiles();
		const images = files.filter((file) => isImage(file.mimeType)).map((file) => file.fileId);
		if (images.length > 0) await this.trackFileIds(...images);
		return files;
	};

	openModal = (options: { params?: unknown; [key: string]: unknown }) => {
		if (this.openai) {
			this.openai.requestModal(options);
			return;
		}
		this.display = { mode: "modal", params: options.params };
		for (const listener of this.displayListeners) listener();
	};

	closeModal = () => {
		// ChatGPT owns its modal's lifecycle.
		if (this.openai) return;
		this.display = { mode: "inline" };
		for (const listener of this.displayListeners) listener();
	};

	setOpenInAppUrl = (href: string) => {
		if (!this.openai) return Promise.reject(new NotSupportedError("setOpenInAppUrl"));
		const trimmed = href.trim();
		if (!trimmed) return Promise.reject(new Error("The href parameter is required."));
		return this.openai.setOpenInAppUrl({ href: trimmed });
	};

	/** ChatGPT shows an image the widget uploaded only once its id is in the widget state. */
	private async trackFileIds(...fileIds: string[]) {
		if (!this.openai) return;
		const current = this.openai.widgetState;
		const state: OpenAiWidgetState = current
			? { ...current }
			: { modelContent: {}, privateContent: {} };
		state.imageIds ??= [];
		state.imageIds.push(...fileIds);
		await this.openai.setWidgetState(state);
	}

	private restore(viewUUID: string): void {
		try {
			const key = findStorageKey(viewUUID);
			if (!key) return;
			const stored = localStorage.getItem(key);
			if (stored === null) return;
			this.viewState = JSON.parse(stored) as WidgetState;
			for (const listener of this.viewStateListeners) listener();
		} catch (error) {
			console.error(error);
		}
	}

	/** Under `ww:<time>:<viewUUID>`, keeping the newest 200 widgets' state. */
	private persist(state: WidgetState): void {
		if (!this.viewUUID || state === null) return;
		try {
			const old = findStorageKey(this.viewUUID);
			if (old) localStorage.removeItem(old);
			localStorage.setItem(
				`${STORAGE_PREFIX}${Date.now()}:${this.viewUUID}`,
				JSON.stringify(state),
			);
			const keys: string[] = [];
			for (let i = 0; i < localStorage.length; i++) {
				const key = localStorage.key(i);
				if (key?.startsWith(STORAGE_PREFIX)) keys.push(key);
			}
			if (keys.length <= MAX_STORAGE_ENTRIES) return;
			keys.sort();
			for (const key of keys.slice(0, keys.length - MAX_STORAGE_ENTRIES))
				localStorage.removeItem(key);
		} catch (error) {
			console.error(error);
		}
	}
}

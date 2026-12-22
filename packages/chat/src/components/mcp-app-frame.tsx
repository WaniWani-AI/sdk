"use client";

import {
	type ModelContextUpdate,
	mergeModelContext,
} from "@waniwani/core/shared/model-context";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	resolveWidgetResourceUri,
	type ToolDefinitionsMap,
} from "../ai-elements/tool";
import { useTranslation } from "../i18n";
import { startWidget, type WidgetTimer } from "../lib/timing";
import { useWidgetTimingSink } from "../lib/timing-context";
import { cn } from "../lib/utils";

const DEFAULT_RESOURCE_ENDPOINT = "/api/mcp/resource";
const MAX_HEIGHT = 500;
const DEFAULT_HEIGHT = 0;
const AUTOHEIGHT_PADDING = 16;
const PROTOCOL_VERSION = "2026-01-26";
const RESIZE_ANIMATION_MS = 300;
const HANDSHAKE_TIMEOUT_MS = 3000;
const MAX_RETRIES = 3;
/** How long a frame that says it is initialized may take to report a size before we report what we have. */
const SIZE_REPORT_TIMEOUT_MS = 2000;

const OPENABLE_PROTOCOLS = new Set(["http:", "https:", "mailto:", "tel:"]);

/** The sandbox of the widget frame when the chat has no `sandboxUrl`. */
const DIRECT_FRAME_SANDBOX =
	"allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox";
/**
 * The sandbox of the outer frame when the chat has a `sandboxUrl`. That frame
 * is the proxy page on its own origin; it needs `allow-same-origin` to run as
 * that origin, never as the host's.
 */
const SANDBOX_PROXY_FRAME_SANDBOX =
	"allow-scripts allow-same-origin allow-forms";
/**
 * The sandbox the proxy page gives the inner frame that holds the widget.
 * Without `allow-same-origin` the widget has an opaque origin: no cookie, no
 * storage, no access to the proxy page or the host.
 */
export const SANDBOXED_WIDGET_SANDBOX = "allow-scripts allow-forms";
export const SANDBOX_PROXY_READY_METHOD =
	"ui/notifications/sandbox-proxy-ready";
export const SANDBOX_RESOURCE_READY_METHOD =
	"ui/notifications/sandbox-resource-ready";

/** The JSON-RPC error a read-only chat answers to `tools/call` and `ui/message`. */
export const READ_ONLY_ERROR = {
	code: -32601,
	message: "This conversation is read-only",
};

/**
 * The origin the host talks to when the widget sits behind a sandbox proxy
 * page. Messages to the frame are sent only to that origin, and messages from
 * the frame are accepted only from it.
 */
export function sandboxOriginOf(sandboxUrl: string): string {
	return new URL(sandboxUrl).origin;
}

/**
 * Reads the widget HTML from the JSON answer of a resource endpoint
 * (`{ uri, html }`), the shape it returns for a sandboxed frame.
 */
export function widgetHtmlFromResourceJson(body: unknown): string | undefined {
	if (!body || typeof body !== "object" || !("html" in body)) {
		return undefined;
	}
	const html = body.html;
	return typeof html === "string" && html.length > 0 ? html : undefined;
}

/**
 * The domains a widget declares in its resource's `_meta.ui.csp` (MCP Apps).
 * The sandbox proxy page builds the widget's CSP from them.
 */
export type WidgetCsp = {
	connectDomains?: string[];
	resourceDomains?: string[];
	frameDomains?: string[];
	baseUriDomains?: string[];
};

const WIDGET_CSP_KEYS: (keyof WidgetCsp)[] = [
	"connectDomains",
	"resourceDomains",
	"frameDomains",
	"baseUriDomains",
];

/**
 * Reads the declared widget domains from the JSON answer of a resource
 * endpoint (`{ uri, html, csp }`). Only string entries of the four MCP Apps
 * lists are kept; anything else gives no CSP, and the proxy page then applies
 * its default, which allows no outside origin.
 */
export function widgetCspFromResourceJson(
	body: unknown,
): WidgetCsp | undefined {
	if (!body || typeof body !== "object" || !("csp" in body)) {
		return undefined;
	}
	const csp = body.csp;
	if (!csp || typeof csp !== "object") {
		return undefined;
	}
	const result: WidgetCsp = {};
	for (const key of WIDGET_CSP_KEYS) {
		const list: unknown = Reflect.get(csp, key);
		if (Array.isArray(list)) {
			result[key] = list.filter(
				(entry): entry is string => typeof entry === "string",
			);
		}
	}
	return result;
}

/**
 * Whether a widget's `ui/open-link` URL may be opened. The widget's content
 * comes from the MCP server, so a `javascript:` or `data:` URL never reaches
 * `window.open`, which would run it against the host page's origin.
 */
export function isOpenableLink(url: string): boolean {
	try {
		return OPENABLE_PROTOCOLS.has(new URL(url, window.location.href).protocol);
	} catch {
		return false;
	}
}

function normalizeString(value: unknown): string | undefined {
	if (typeof value !== "string") {
		return undefined;
	}
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

export function resultProducesWidget(result: {
	_meta?: Record<string, unknown>;
}): boolean {
	const meta = result._meta;
	if (!meta || typeof meta !== "object") {
		return false;
	}

	const openaiTemplate = normalizeString(meta["openai/outputTemplate"]);
	if (openaiTemplate) {
		return true;
	}

	const uiMeta = meta.ui;
	if (!uiMeta || typeof uiMeta !== "object") {
		return false;
	}

	const resourceUri = normalizeString(
		(uiMeta as Record<string, unknown>).resourceUri,
	);
	return Boolean(resourceUri);
}

/**
 * Decide whether the text of a tool call result should be auto-injected as
 * a follow-up user message. We skip auto-injection when the tool produces
 * a widget — in that case the widget will render instead of a text bubble.
 *
 * Checks widget binding the spec-canonical way: look up the tool by name
 * in the cached definition catalog first, then fall back to the result's
 * own `_meta` (legacy path).
 */
function shouldAutoInjectToolResultText(
	toolName: string | undefined,
	result: {
		_meta?: Record<string, unknown>;
	},
	toolDefinitions: ToolDefinitionsMap | undefined,
): boolean {
	if (resolveWidgetResourceUri(toolName, result, toolDefinitions)) {
		return false;
	}
	return result._meta?.["waniwani/autoInjectResultText"] !== false;
}

export type McpAppDisplayMode = "inline" | "pip" | "fullscreen";

export interface McpAppFrameProps {
	resourceUri: string;
	toolInput: Record<string, unknown>;
	toolResult: {
		content?: Array<{ type: string; text?: string }>;
		structuredContent?: Record<string, unknown>;
		_meta?: Record<string, unknown>;
	};
	resourceEndpoint?: string;
	chatSessionId?: string;
	isDark?: boolean;
	className?: string;
	/** When true, the iframe height auto-adapts to its content. Set via `_meta.ui.autoHeight` in the tool result. */
	autoHeight?: boolean;
	/** Called when the view requests to open a URL */
	onOpenLink?: (url: string) => void;
	/** Called when a widget sends a follow-up message via `ui/message` */
	onFollowUp?: (message: {
		role: string;
		content: Array<{ type: string; text?: string }>;
		modelContext?: ModelContextUpdate;
	}) => void;
	/** Called when a widget calls a tool via `tools/call` (MCP Apps standard). */
	onCallTool?: (params: {
		name: string;
		arguments: Record<string, unknown>;
	}) => Promise<{
		content?: Array<{ type: string; text?: string }>;
		structuredContent?: Record<string, unknown>;
		_meta?: Record<string, unknown>;
	}>;
	/** Called when the widget requests a display mode change (e.g. "fullscreen" for expand) */
	onDisplayModeChange?: (mode: McpAppDisplayMode) => void;
	/** When true, the iframe fills its container (fullscreen mode). */
	isFullscreen?: boolean;
	/**
	 * Cached tool catalog keyed by tool name. Passed through so that
	 * follow-up `tools/call` requests from the widget iframe can be
	 * correctly classified as widget-producing (spec-canonical definition
	 * lookup) vs. plain (result text auto-injected).
	 */
	toolDefinitions?: ToolDefinitionsMap;
	/**
	 * URL of a sandbox proxy page on another origin. When set, the frame loads
	 * that page instead of the resource, the host fetches the resource as JSON
	 * (`{ uri, html }`) and hands the HTML to the proxy page, which renders it
	 * in an inner frame with an opaque origin. When unset, the frame loads the
	 * resource URL directly, as before.
	 */
	sandboxUrl?: string;
	/**
	 * When true, the widget's `tools/call` and `ui/message` requests are
	 * refused with {@link READ_ONLY_ERROR}. Links still open.
	 */
	readOnly?: boolean;
}

export function McpAppFrame({
	resourceUri,
	toolInput,
	toolResult,
	resourceEndpoint = DEFAULT_RESOURCE_ENDPOINT,
	chatSessionId,
	isDark = false,
	className,
	autoHeight = false,
	onOpenLink,
	onFollowUp,
	onCallTool,
	onDisplayModeChange,
	isFullscreen = false,
	toolDefinitions,
	sandboxUrl: sandboxUrlProp,
	readOnly = false,
}: McpAppFrameProps) {
	const sandboxUrl = sandboxUrlProp || undefined;
	const iframeRef = useRef<HTMLIFrameElement>(null);
	const toolInputRef = useRef(toolInput);
	const toolResultRef = useRef(toolResult);
	const lastSizeRef = useRef({ width: 0, height: 0 });
	const animationRef = useRef<Animation | null>(null);
	const initializedRef = useRef(false);
	const retryCountRef = useRef(0);
	const displayModeRef = useRef<McpAppDisplayMode>("inline");
	// The user's language for the widget. Not the chat's own `locale`: that is
	// one of the few languages the chat has text in, the widget may have others.
	const { pageLocale } = useTranslation();
	const locale =
		pageLocale ??
		(typeof navigator === "undefined" ? undefined : navigator.language);
	const localeRef = useRef(locale);
	const [height, setHeight] = useState(DEFAULT_HEIGHT);
	const [width, setWidth] = useState<number | undefined>(undefined);
	const onOpenLinkRef = useRef(onOpenLink);
	const onFollowUpRef = useRef(onFollowUp);
	const onCallToolRef = useRef(onCallTool);
	const onDisplayModeChangeRef = useRef(onDisplayModeChange);
	const chatSessionIdRef = useRef(chatSessionId);
	const toolDefinitionsRef = useRef(toolDefinitions);
	const readOnlyRef = useRef(readOnly);

	toolInputRef.current = toolInput;
	toolResultRef.current = toolResult;
	onOpenLinkRef.current = onOpenLink;
	onFollowUpRef.current = onFollowUp;
	onCallToolRef.current = onCallTool;
	onDisplayModeChangeRef.current = onDisplayModeChange;
	chatSessionIdRef.current = chatSessionId;
	toolDefinitionsRef.current = toolDefinitions;
	readOnlyRef.current = readOnly;
	localeRef.current = locale;

	const clampHeight = useCallback(
		(h: number) => {
			if (autoHeight) {
				return Math.max(h + AUTOHEIGHT_PADDING, 0);
			}
			return Math.min(Math.max(h, 50), MAX_HEIGHT);
		},
		[autoHeight],
	);

	// Build the iframe src URL via string concatenation so the value is
	// stable across SSR and CSR — `new URL(..., window.location.href)`
	// would produce an absolute URL that differs between server (falling
	// back to a stub origin) and client, causing a hydration mismatch
	// and a wasted iframe load against the stub origin before hydration
	// corrects it. The browser resolves relative URLs against the
	// document itself, so this works for both absolute and relative
	// `resourceEndpoint` values. Callers may pre-populate query params on
	// `resourceEndpoint` (e.g. the embed appends a `token` so the
	// cross-origin GET carries auth) — the separator check handles that.
	const iframeSrc = useMemo(() => {
		const separator = resourceEndpoint.includes("?") ? "&" : "?";
		return `${resourceEndpoint}${separator}uri=${encodeURIComponent(resourceUri)}`;
	}, [resourceEndpoint, resourceUri]);

	const sandboxOrigin = useMemo(
		() => (sandboxUrl ? sandboxOriginOf(sandboxUrl) : undefined),
		[sandboxUrl],
	);
	const targetOrigin = sandboxOrigin ?? "*";

	const timingSink = useWidgetTimingSink();
	const timingRef = useRef<WidgetTimer | null>(null);
	const sizeTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
		undefined,
	);
	useEffect(() => {
		const timer = startWidget(resourceUri, timingSink);
		timingRef.current = timer;
		return () => {
			clearTimeout(sizeTimerRef.current);
			if (!timer.has("initialized")) {
				timer.report("timeout", retryCountRef.current);
			}
			timingRef.current = null;
		};
	}, [resourceUri, timingSink]);

	const isDarkRef = useRef(isDark);
	isDarkRef.current = isDark;

	// Mirror `isFullscreen` into a ref so the long-lived postMessage handler
	// reads the current value (it isn't in that effect's dep list). The size
	// handler only runs on async postMessages, always after this effect has
	// committed, so syncing the ref here is timely.
	//
	// In fullscreen the iframe fills its container (`height: 100%`). A widget
	// still emits `size-changed` for its content, and applying that (via the
	// `fill: "forwards"` height animation, which overrides the inline `100%`)
	// would shrink the frame to the reported/clamped height; the widget then
	// re-measures the smaller frame and reports again — an endless resize loop.
	// So height reports are ignored while fullscreen (see the size-changed
	// handler). On toggle, cancel any in-flight animation and invalidate the
	// dedup cache so the first report in the new mode is always applied.
	const isFullscreenRef = useRef(isFullscreen);
	useEffect(() => {
		isFullscreenRef.current = isFullscreen;
		lastSizeRef.current.height = -1;
		if (animationRef.current) {
			animationRef.current.cancel();
			animationRef.current = null;
		}
	}, [isFullscreen]);

	// Send theme and locale changes to the iframe (only after handshake is complete)
	useEffect(() => {
		if (!initializedRef.current) {
			return;
		}
		const iframe = iframeRef.current;
		if (!iframe?.contentWindow) {
			return;
		}

		iframe.contentWindow.postMessage(
			{
				jsonrpc: "2.0",
				method: "ui/notifications/host-context-changed",
				params: {
					theme: isDark ? "dark" : "light",
					locale,
				},
			},
			targetOrigin,
		);
	}, [isDark, locale, targetOrigin]);

	// Synchronous postMessage protocol handler — no async imports, no timing issues.
	// Handles the MCP UI protocol (ui/initialize, notifications, etc.) directly.
	useEffect(() => {
		const iframe = iframeRef.current;
		if (!iframe) {
			return;
		}

		let disposed = false;
		let handshakeReceived = false;
		let pendingModelContext: ModelContextUpdate | null = null;
		let pendingToolResult: {
			text: string;
			timer: ReturnType<typeof setTimeout>;
		} | null = null;

		// Retry: reload iframe if handshake doesn't arrive in time. A sandboxed
		// frame is never reloaded: its URL must stay the bare proxy page URL, and
		// the proxy page announces itself until the host answers.
		const handshakeTimer = setTimeout(() => {
			if (disposed || handshakeReceived || sandboxOrigin) {
				return;
			}
			if (retryCountRef.current >= MAX_RETRIES) {
				return;
			}
			retryCountRef.current += 1;
			// Force reload with a cache-busting param
			const url = new URL(iframe.src);
			url.searchParams.set("_retry", String(retryCountRef.current));
			iframe.src = url.toString();
		}, HANDSHAKE_TIMEOUT_MS);

		const postToIframe = (msg: Record<string, unknown>) => {
			iframe.contentWindow?.postMessage(msg, targetOrigin);
		};

		// Sandboxed frame: the widget HTML goes to the proxy page once both the
		// fetched HTML and the proxy page's ready announcement are here, in
		// whichever order they arrive.
		const resourceFetch = new AbortController();
		let widgetHtml: string | null = null;
		let widgetCsp: WidgetCsp | undefined;
		let proxyReady = false;
		let resourceSent = false;
		const sendResourceToProxy = () => {
			if (resourceSent || !proxyReady || widgetHtml === null) {
				return;
			}
			resourceSent = true;
			postToIframe({
				jsonrpc: "2.0",
				method: SANDBOX_RESOURCE_READY_METHOD,
				params: {
					html: widgetHtml,
					sandbox: SANDBOXED_WIDGET_SANDBOX,
					...(widgetCsp && { csp: widgetCsp }),
				},
			});
		};
		if (sandboxOrigin) {
			fetch(iframeSrc, {
				credentials: "same-origin",
				headers: { Accept: "application/json" },
				signal: resourceFetch.signal,
			})
				.then((response) => (response.ok ? response.json() : undefined))
				.then((body: unknown) => {
					if (disposed) {
						return;
					}
					const html = widgetHtmlFromResourceJson(body);
					if (html === undefined) {
						timingRef.current?.report("error", retryCountRef.current);
						return;
					}
					widgetHtml = html;
					widgetCsp = widgetCspFromResourceJson(body);
					sendResourceToProxy();
				})
				.catch(() => {
					if (!disposed) {
						timingRef.current?.report("error", retryCountRef.current);
					}
				});
		}

		const handleMessage = (event: MessageEvent) => {
			if (disposed) {
				return;
			}
			if (event.source !== iframe.contentWindow) {
				return;
			}
			if (sandboxOrigin && event.origin !== sandboxOrigin) {
				return;
			}

			const data = event.data;

			if (!data || typeof data !== "object" || data.jsonrpc !== "2.0") {
				return;
			}

			const method: string | undefined = data.method;
			const id: number | string | undefined = data.id;

			// The sandbox proxy page is loaded and waits for the widget HTML.
			if (method === SANDBOX_PROXY_READY_METHOD) {
				if (sandboxOrigin) {
					proxyReady = true;
					sendResourceToProxy();
				}
				return;
			}

			// ui/initialize — widget requests handshake
			if (method === "ui/initialize" && id != null) {
				handshakeReceived = true;
				timingRef.current?.mark("initialize");
				clearTimeout(handshakeTimer);
				postToIframe({
					jsonrpc: "2.0",
					id,
					result: {
						protocolVersion: data.params?.protocolVersion ?? PROTOCOL_VERSION,
						hostInfo: { name: "Waniwani Chat", version: "1.0.0" },
						hostCapabilities: {
							openLinks: {},
							message: {
								text: {},
							},
							tools: {},
							updateModelContext: {
								text: {},
								structuredContent: {},
							},
						},
						hostContext: {
							theme: isDarkRef.current ? "dark" : "light",
							displayMode: displayModeRef.current,
							locale: localeRef.current,
						},
					},
				});
				return;
			}

			// ui/notifications/initialized — widget confirms init, we send tool data
			if (method === "ui/notifications/initialized") {
				initializedRef.current = true;
				timingRef.current?.mark("initialized");
				sizeTimerRef.current = setTimeout(
					() => timingRef.current?.report("ok", retryCountRef.current),
					SIZE_REPORT_TIMEOUT_MS,
				);
				const input = toolInputRef.current;
				const result = toolResultRef.current;
				const resultMeta =
					result._meta && typeof result._meta === "object"
						? result._meta
						: null;
				const normalizedChatSessionId = normalizeString(
					chatSessionIdRef.current,
				);
				const waniwaniMeta =
					resultMeta &&
					typeof resultMeta.waniwani === "object" &&
					resultMeta.waniwani !== null
						? (resultMeta.waniwani as Record<string, unknown>)
						: null;
				const forwardedWaniwaniMeta =
					waniwaniMeta || normalizedChatSessionId
						? {
								...(waniwaniMeta ?? {}),
								...(normalizedChatSessionId
									? { sessionId: normalizedChatSessionId }
									: {}),
							}
						: undefined;
				const forwardedMeta =
					resultMeta || forwardedWaniwaniMeta
						? {
								...(resultMeta ?? {}),
								...(forwardedWaniwaniMeta
									? { waniwani: forwardedWaniwaniMeta }
									: {}),
							}
						: undefined;

				postToIframe({
					jsonrpc: "2.0",
					method: "ui/notifications/tool-input",
					params: { arguments: input },
				});

				const content = result.content ?? [
					{ type: "text", text: JSON.stringify(result) },
				];
				postToIframe({
					jsonrpc: "2.0",
					method: "ui/notifications/tool-result",
					params: {
						content,
						structuredContent: result.structuredContent,
						_meta: forwardedMeta,
						// Compatibility: some clients inspect `meta` instead of `_meta`.
						meta: forwardedMeta,
					},
				});
				return;
			}

			// ui/notifications/size-changed — widget reports content size
			if (method === "ui/notifications/size-changed") {
				clearTimeout(sizeTimerRef.current);
				timingRef.current?.mark("firstSize");
				timingRef.current?.report("ok", retryCountRef.current);
				const params = data.params;
				const newHeight =
					typeof params?.height === "number" ? params.height : undefined;
				const newWidth =
					typeof params?.width === "number" ? params.width : undefined;

				// Deduplicate — only update if values actually changed (prevents feedback loops)
				const last = lastSizeRef.current;
				const heightChanged =
					newHeight !== undefined && newHeight !== last.height;
				const widthChanged = newWidth !== undefined && newWidth !== last.width;

				if (!heightChanged && !widthChanged) {
					return;
				}

				if (heightChanged && newHeight !== undefined) {
					last.height = newHeight;
					// While fullscreen, the iframe must stay at `height: 100%`; applying
					// the reported content height here would override that and trigger a
					// resize feedback loop with the widget (see the toggle effect above).
					if (isFullscreenRef.current) {
						return;
					}
					const clamped = clampHeight(newHeight);

					// Get current visual height before canceling the old animation
					const from = iframe.getBoundingClientRect().height;

					// Cancel previous animation so its fill: "forwards" stops overriding inline style
					if (animationRef.current) {
						animationRef.current.cancel();
						animationRef.current = null;
					}

					// Set the target height in React state (takes effect once no animation overrides it)
					setHeight(clamped);

					// Animate the height transition
					if (iframe.animate && Math.abs(from - clamped) > 2) {
						const anim = iframe.animate(
							[{ height: `${from}px` }, { height: `${clamped}px` }],
							{
								duration: RESIZE_ANIMATION_MS,
								easing: "ease-out",
								fill: "forwards",
							},
						);
						animationRef.current = anim;
						// Once done, remove the animation so the inline style is the source of truth
						anim.onfinish = () => {
							if (animationRef.current === anim) {
								anim.cancel();
								animationRef.current = null;
							}
						};
					}
				}

				if (widthChanged && autoHeight && newWidth !== undefined) {
					last.width = newWidth;
					setWidth(newWidth);
				}
				return;
			}

			// ui/open-link — widget requests to open a URL
			if (method === "ui/open-link" && id != null) {
				const url = data.params?.url;
				if (typeof url === "string" && isOpenableLink(url)) {
					if (onOpenLinkRef.current) {
						onOpenLinkRef.current(url);
					} else {
						window.open(url, "_blank", "noopener,noreferrer");
					}
				}
				postToIframe({ jsonrpc: "2.0", id, result: {} });
				return;
			}

			// ui/message — widget sends a chat message
			if (method === "ui/message" && id != null) {
				if (readOnlyRef.current) {
					postToIframe({ jsonrpc: "2.0", id, error: READ_ONLY_ERROR });
					return;
				}
				if (onFollowUpRef.current && data.params) {
					let params = data.params;
					const modelContext = pendingModelContext;
					pendingModelContext = null;
					// Merge pending tool result into the follow-up message
					if (pendingToolResult) {
						clearTimeout(pendingToolResult.timer);
						const toolText = pendingToolResult.text;
						pendingToolResult = null;
						const existingText = (params.content ?? [])
							.map((c: { text?: string }) => c.text ?? "")
							.join("")
							.trim();
						params = {
							...params,
							content: [
								{ type: "text", text: `${existingText}\n\n${toolText}` },
							],
						};
					}
					onFollowUpRef.current({
						...params,
						...(modelContext ? { modelContext } : {}),
					});
				}
				postToIframe({ jsonrpc: "2.0", id, result: {} });
				return;
			}

			// ui/update-model-context — widget updates hidden model context
			if (method === "ui/update-model-context" && id != null) {
				pendingModelContext = mergeModelContext(
					pendingModelContext,
					data.params as ModelContextUpdate,
				);
				postToIframe({ jsonrpc: "2.0", id, result: {} });
				return;
			}

			// tools/call — widget calls a server tool (MCP Apps standard)
			if (method === "tools/call" && id != null) {
				if (readOnlyRef.current) {
					postToIframe({ jsonrpc: "2.0", id, error: READ_ONLY_ERROR });
					return;
				}
				const handler = onCallToolRef.current;
				if (!handler) {
					postToIframe({
						jsonrpc: "2.0",
						id,
						error: { code: -32601, message: "tools/call not supported" },
					});
					return;
				}
				const calledToolName = data.params?.name;
				handler({
					name: calledToolName,
					arguments: data.params?.arguments ?? {},
				})
					.then((result) => {
						postToIframe({ jsonrpc: "2.0", id, result });

						// Schedule auto-injection for non-widget tool results. Plain
						// tools may still return structuredContent, so the presence of
						// structuredContent alone is not enough to decide this.
						const text = result.content
							?.map((c) => c.text ?? "")
							.join("")
							.trim();
						if (
							text &&
							shouldAutoInjectToolResultText(
								calledToolName,
								result,
								toolDefinitionsRef.current,
							)
						) {
							if (pendingToolResult) {
								clearTimeout(pendingToolResult.timer);
							}
							pendingToolResult = {
								text,
								timer: setTimeout(() => {
									if (disposed) {
										return;
									}
									const modelContext = pendingModelContext;
									pendingModelContext = null;
									pendingToolResult = null;
									onFollowUpRef.current?.({
										role: "user",
										content: [{ type: "text", text }],
										...(modelContext ? { modelContext } : {}),
									});
								}, 500),
							};
						}
					})
					.catch((err: unknown) => {
						const message =
							err instanceof Error ? err.message : "Tool call failed";
						postToIframe({
							jsonrpc: "2.0",
							id,
							error: { code: -32000, message },
						});
					});
				return;
			}

			// ui/request-display-mode — widget requests fullscreen/inline/pip
			if (method === "ui/request-display-mode" && id != null) {
				const requested = data.params?.mode;
				const granted =
					requested === "fullscreen" ||
					requested === "inline" ||
					requested === "pip"
						? requested
						: "inline";
				displayModeRef.current = granted;
				// Reply with the granted mode
				postToIframe({
					jsonrpc: "2.0",
					id,
					result: { mode: granted },
				});
				// Notify the widget of the context change
				postToIframe({
					jsonrpc: "2.0",
					method: "ui/notifications/host-context-changed",
					params: { displayMode: granted },
				});
				onDisplayModeChangeRef.current?.(granted);
				return;
			}

			// ui/resource-teardown — graceful shutdown
			if (method === "ui/resource-teardown" && id != null) {
				postToIframe({ jsonrpc: "2.0", id, result: {} });
				return;
			}

			// ping — keep-alive
			if (method === "ping" && id != null) {
				postToIframe({ jsonrpc: "2.0", id, result: {} });
			}
		};

		window.addEventListener("message", handleMessage);

		return () => {
			disposed = true;
			resourceFetch.abort();
			clearTimeout(handshakeTimer);
			if (pendingToolResult) {
				clearTimeout(pendingToolResult.timer);
			}
			window.removeEventListener("message", handleMessage);
		};
	}, [autoHeight, clampHeight, iframeSrc, sandboxOrigin, targetOrigin]);

	return (
		<iframe
			key={sandboxUrl ? `${sandboxUrl} ${iframeSrc}` : undefined}
			ref={iframeRef}
			src={sandboxUrl ?? iframeSrc}
			onLoad={() => timingRef.current?.mark("iframeLoad")}
			sandbox={sandboxUrl ? SANDBOX_PROXY_FRAME_SANDBOX : DIRECT_FRAME_SANDBOX}
			referrerPolicy={sandboxUrl ? "no-referrer" : undefined}
			className={cn(
				!isFullscreen && "ww:rounded-md ww:border ww:border-border",
				className,
			)}
			style={{
				height: isFullscreen ? "100%" : height,
				minWidth: isFullscreen || !width ? undefined : `min(${width}px, 100%)`,
				width: "100%",
				border: "none",
				colorScheme: isDark ? "dark" : "auto",
			}}
			title="MCP App"
		/>
	);
}

"use client";

import type { Consent } from "@waniwani/core/shared/consent";
import type { FrontendTrackingClient } from "@waniwani/core/tracking/frontend";
import {
	forwardRef,
	type ReactNode,
	useCallback,
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import type {
	ChatClassNames,
	ChatHandle,
	VisitorIdInput,
	WelcomeConfig,
} from "../@types";
import { ComposerChat, type ComposerChatHandle } from "../embed/composer-chat";
import type { EmbedConfig } from "../embed/config";
import { resolveConfig } from "../embed/config";
import {
	CONTAINER_ATTR,
	createCustomCssLink,
	prepareComposerContainer,
	prepareInlineContainer,
} from "../embed/container";
import { FloatingChat, type FloatingChatHandle } from "../embed/floating-chat";
import { InlineChat, type InlineChatHandle } from "../embed/inline-chat";
import { createEmbedTrackClient, startEmbedServices } from "../embed/services";
import type { WidgetEvent } from "../embed/widget-events";
import { useConsentProp } from "../hooks/use-consent";
import { createNoopChatTrackClient } from "../lib/chat-track";
import {
	applyVisitorId,
	getOrCreateVisitorId,
	setVisitorId,
} from "../lib/visitor-context";

const DEFAULT_API = "https://app.waniwani.ai/api/mcp/chat";

// Layout effects warn during a server render; there is no DOM to prepare there.
const useIsomorphicLayoutEffect =
	typeof window === "undefined" ? useEffect : useLayoutEffect;

/** Top-level props of `WaniwaniChat` that are also `init()` options. */
type TopLevelOptions =
	| "token"
	| "channelId"
	| "visitorId"
	| "consent"
	| "onEvent";

/**
 * Per-page options for `WaniwaniChat`: every option `WaniWani.chat.init()`
 * takes (`mode`, `panelLayout`, `composer`, `sendIcon`, `appearance`,
 * `avatar`, …), with the same names, types and defaults, plus a few React-only
 * fields. The type is derived from the script's own config, so an option added
 * to the script is an option here too. The Waniwani dashboard stays the source
 * of truth for the agent's display config; these override it on this page.
 */
export interface WaniwaniChatOverrides
	extends Omit<Partial<EmbedConfig>, TopLevelOptions> {
	/**
	 * Controls rendered at the right end of the sticky header, after the New
	 * chat and history buttons, sharing their row and alignment. Shows the
	 * header when set, unless `hideHeader` is true. Inline only.
	 */
	headerActions?: ReactNode;
	/**
	 * Rich welcome screen with a React node as its icon. Takes precedence over
	 * `welcomeTitle` / `welcomeMessage`. Inline only.
	 */
	welcome?: WelcomeConfig;
	/** Per-slot class name overrides. See `ChatClassNames`. Inline only. */
	classNames?: ChatClassNames;
	/** Enable file attachments in the input. Inline only. */
	allowAttachments?: boolean;
	/**
	 * @deprecated Ignored. Every turn goes through `api`. Removed in 2.0.0.
	 */
	sessionApi?: string;
}

/**
 * Hosted-tier Waniwani chat: `embed.js` as a React component. It renders the
 * same components the script mounts, takes the same options (in `overrides`),
 * starts the same services (WebMCP, agent beacon, host-page tracking) and
 * exposes the same controls on its ref (`open`, `close`, `toggle`,
 * `sendMessage`, `track`, `identify`, `setVisitorId`, …).
 *
 * Configure the agent in the Waniwani dashboard; the component fetches that
 * config on mount. Pass a `wwp_...` token and the agent's `channelId`.
 *
 * If you are self-hosting the chat backend, use {@link ChatEmbed} instead.
 *
 * @example
 * ```tsx
 * <WaniwaniChat
 *   token="wwp_..."
 *   channelId="51c3658a-..."
 *   visitorId={() => amplitude.getDeviceId()}
 *   overrides={{ mode: "composer", panelLayout: "sidebar" }}
 * />
 * ```
 */
export interface WaniwaniChatProps {
	/** Public token (`wwp_...`) from the Waniwani dashboard. `data-token`. */
	token: string;
	/** Agent channel ID: routes the conversation to the right agent. `data-channel-id`. */
	channelId?: string;
	/**
	 * Override the anonymous visitor id the widget generates with one you
	 * already track (a PostHog / Amplitude / Segment distinct id, your own
	 * cookie, etc.). The chat sends it on every request, so Waniwani sessions
	 * and events correlate to the same visitor, and server-side MCP tools and
	 * flows read it back as `context.waniwani.visitorId`.
	 *
	 * A string, or a resolver that returns one, sync
	 * (`() => posthog.get_distinct_id()`) or async
	 * (`async () => (await sdk.ready()).id`). Read live on each request, so
	 * updating it applies to the next message. A blank or failed result is
	 * ignored, keeping the auto-generated, `localStorage`-persisted id.
	 * `data-visitor-id`.
	 */
	visitorId?: VisitorIdInput;
	/**
	 * The visitor's answer to your consent banner: `"granted"` (default),
	 * `"pending"` or `"denied"`. Pass the live state, and `"pending"` until the
	 * banner has answered: `undefined` means not set. It is applied on mount and
	 * when its value changes. In `"pending"` and `"denied"` the chat works, uses
	 * no browser storage and sends no page view or suggestion event. A value it
	 * does not know counts as `"pending"`. `data-consent`.
	 */
	consent?: Consent;
	/**
	 * Class names for the element `WaniwaniChat` renders in place: the chat
	 * root inline, the composer's wrapper in `composer` mode. Unused in
	 * `floating` and `off` mode, which render nothing in place.
	 */
	className?: string;
	/** Every `init()` option, plus the React-only fields. */
	overrides?: WaniwaniChatOverrides;
	/**
	 * Callback fired on chat lifecycle events, as `init({ onEvent })`. Every
	 * event carries the `mode`. Message events never include the message
	 * text. Exceptions thrown by the callback are swallowed.
	 */
	onEvent?: (event: WidgetEvent) => void;
}

/**
 * The `init()` options inside `overrides`, without the React-only fields.
 * Exported for the parity test.
 */
export function overridesToConfig(
	overrides: WaniwaniChatOverrides | undefined,
): Partial<EmbedConfig> {
	if (!overrides) {
		return {};
	}
	const {
		headerActions: _headerActions,
		welcome: _welcome,
		classNames: _classNames,
		allowAttachments: _allowAttachments,
		sessionApi: _sessionApi,
		...options
	} = overrides;
	return options;
}

/**
 * Keys a value on its content. `overrides` is usually an object literal, so
 * its identity changes on every render; keying on content keeps the resolved
 * config, and the effects keyed on it, from churning. Functions (in
 * `messages`) are left out of the key, so pass a stable `messages` object if
 * it carries function-valued keys that change.
 */
function useStable<T>(value: T): T {
	const key = JSON.stringify(value) ?? "";
	const ref = useRef({ key, value });
	if (ref.current.key !== key) {
		ref.current = { key, value };
	}
	return ref.current.value;
}

/** Drops undefined keys, so a spread never erases what the config resolved. */
function defined<T extends object>(obj: T): Partial<T> {
	return Object.fromEntries(
		Object.entries(obj).filter(([, v]) => v !== undefined),
	) as Partial<T>;
}

/** What every surface hands back: the script's mounted-embed shape. */
interface SurfaceHandle {
	open: () => void;
	close: () => void;
	toggle: () => void;
	sendMessage: (text: string) => void;
	sendMessageAndWait: (text: string) => Promise<unknown>;
	reset: () => void;
	restart: () => void;
	copyConversation: () => Promise<boolean>;
	focus: () => void;
	getMessages: () => import("ai").UIMessage[];
	getSessionId: () => string | undefined;
}

function inlineSurface(handle: InlineChatHandle | null): SurfaceHandle | null {
	const chat = handle?.chat;
	if (!chat) {
		return null;
	}
	// Inline has no panel: the same no-ops `mountInline` returns.
	return {
		open: () => {},
		close: () => {},
		toggle: () => {},
		sendMessage: (text) => chat.sendMessage(text),
		sendMessageAndWait: (text) => chat.sendMessageAndWait(text),
		reset: () => chat.reset(),
		restart: () => chat.restart(),
		copyConversation: () => chat.copyConversation(),
		focus: () => chat.focus(),
		getMessages: () => chat.messages,
		getSessionId: () => chat.sessionId,
	};
}

export const WaniwaniChat = forwardRef<ChatHandle, WaniwaniChatProps>(
	function WaniwaniChat(props, ref) {
		const {
			token,
			channelId,
			className,
			visitorId,
			consent,
			overrides,
			onEvent,
		} = props;

		useConsentProp(consent);

		// `init()` seeds the visitor id once; here it follows the prop. A late
		// async result is dropped after unmount or a change.
		useEffect(() => applyVisitorId(visitorId), [visitorId]);

		// `onEvent` is usually an inline arrow; a stable forwarder keeps it out
		// of the config, so a re-render never re-resolves the config for it.
		const onEventRef = useRef(onEvent);
		onEventRef.current = onEvent;
		const forwardEvent = useCallback((event: WidgetEvent) => {
			onEventRef.current?.(event);
		}, []);

		const options = useStable(overridesToConfig(overrides));
		const programmatic = useMemo<Partial<EmbedConfig>>(
			() => ({
				...options,
				api: options.api ?? DEFAULT_API,
				token,
				channelId,
				onEvent: forwardEvent,
			}),
			[options, token, channelId, forwardEvent],
		);
		const config = useMemo(
			() => resolveConfig(programmatic, undefined, undefined),
			[programmatic],
		);
		const mode = config.mode ?? "inline";

		// WebMCP and the agent beacon, as `init()` starts them. The overlay
		// renders in the page, where the imported `styles.css` applies.
		// biome-ignore lint/correctness/useExhaustiveDependencies: restart only when what the services read changes
		useEffect(() => {
			const services = startEmbedServices(config, { webMcpShadow: false });
			return () => services.destroy();
		}, [
			config.api,
			config.token,
			config.channelId,
			config.mcpServerUrl,
			config.webmcp?.enabled,
			config.agentBeacon,
		]);

		// `data-css`: the script loads it into its shadow root after its own
		// styles. Here it goes at the end of `<head>`, after `styles.css`.
		useEffect(() => {
			const link = createCustomCssLink(config.css);
			if (!link) {
				return;
			}
			document.head.appendChild(link);
			return () => link.remove();
		}, [config.css]);

		// Body-level, click-through overlay for the panel and the floating
		// bar: the host `embed.ts` builds for them. Created after mount, so a
		// server render never touches `document`.
		const needsOverlay = mode === "composer" || mode === "floating";
		const [overlay, setOverlay] = useState<HTMLElement | null>(null);
		useEffect(() => {
			if (!needsOverlay) {
				return;
			}
			const node = document.createElement("div");
			node.setAttribute("data-waniwani-overlay", "");
			node.style.cssText =
				"position:fixed;inset:0;z-index:2147483000;pointer-events:none;";
			document.body.appendChild(node);
			setOverlay(node);
			return () => {
				node.remove();
				setOverlay(null);
			};
		}, [needsOverlay]);

		// The wrapper plays the script's `[data-waniwani-embed]` container:
		// same sizing, card shape, chrome and appearance bridge.
		const containerRef = useRef<HTMLDivElement>(null);
		useIsomorphicLayoutEffect(() => {
			const el = containerRef.current;
			if (!el) {
				return;
			}
			if (mode === "inline") {
				prepareInlineContainer(el, config);
			} else if (mode === "composer") {
				prepareComposerContainer(el, config);
			}
		});

		// Per-URL gating collapses the container, as `embed.ts` does.
		const [visible, setVisible] = useState(true);

		const inlineRef = useRef<InlineChatHandle>(null);
		const composerRef = useRef<ComposerChatHandle>(null);
		const floatingRef = useRef<FloatingChatHandle>(null);
		const surface = (): SurfaceHandle | null =>
			composerRef.current ??
			floatingRef.current ??
			inlineSurface(inlineRef.current);

		// Host-page tracking, as `init()` builds it.
		const trackClientRef = useRef<FrontendTrackingClient | null>(null);
		// biome-ignore lint/correctness/useExhaustiveDependencies: `surface` only reads refs
		useEffect(() => {
			const client = createEmbedTrackClient(
				{ api: config.api, token: config.token, channelId },
				() => surface()?.getSessionId(),
				"no public token configured",
			);
			trackClientRef.current = client;
			return () => {
				trackClientRef.current = null;
				void client.shutdown();
			};
		}, [config.api, config.token, channelId]);

		// biome-ignore lint/correctness/useExhaustiveDependencies: every member reads refs
		useImperativeHandle(ref, (): ChatHandle => {
			const trackClient = (): FrontendTrackingClient =>
				trackClientRef.current ??
				createNoopChatTrackClient("no public token configured");
			const track = Object.assign(
				(event: Parameters<FrontendTrackingClient["track"]>[0]) =>
					trackClient().track(event),
				{
					priceShown: (
						input: Parameters<FrontendTrackingClient["track"]["priceShown"]>[0],
					) => trackClient().track.priceShown(input),
					pricesCompared: (
						input: Parameters<
							FrontendTrackingClient["track"]["pricesCompared"]
						>[0],
					) => trackClient().track.pricesCompared(input),
					optionSelected: (
						input: Parameters<
							FrontendTrackingClient["track"]["optionSelected"]
						>[0],
					) => trackClient().track.optionSelected(input),
					leadQualified: (
						input?: Parameters<
							FrontendTrackingClient["track"]["leadQualified"]
						>[0],
					) => trackClient().track.leadQualified(input),
					converted: (
						input: Parameters<FrontendTrackingClient["track"]["converted"]>[0],
					) => trackClient().track.converted(input),
				},
			);
			return {
				open: () => surface()?.open(),
				close: () => surface()?.close(),
				toggle: () => surface()?.toggle(),
				sendMessage: (text) => surface()?.sendMessage(text),
				sendMessageAndWait: (text) =>
					surface()?.sendMessageAndWait(text) ?? Promise.resolve(undefined),
				reset: () => surface()?.reset(),
				restart: () => surface()?.restart(),
				copyConversation: async () =>
					(await surface()?.copyConversation()) ?? false,
				focus: () => surface()?.focus(),
				get messages() {
					return surface()?.getMessages() ?? [];
				},
				get sessionId() {
					return surface()?.getSessionId();
				},
				track,
				identify: (userId, traits) => trackClient().identify(userId, traits),
				setVisitorId: (id) => setVisitorId(id),
				getVisitorId: () => getOrCreateVisitorId(),
			};
		}, []);

		if (mode === "off") {
			return null;
		}

		if (mode === "floating") {
			return overlay
				? createPortal(
						<FloatingChat
							ref={floatingRef}
							config={config}
							programmatic={programmatic}
						/>,
						overlay,
					)
				: null;
		}

		const containerStyle = visible ? undefined : { display: "none" };

		if (mode === "composer") {
			return (
				<div
					ref={containerRef}
					{...{ [CONTAINER_ATTR]: "composer" }}
					className={className}
					style={containerStyle}
				>
					{overlay && (
						<ComposerChat
							ref={composerRef}
							config={config}
							programmatic={programmatic}
							panelContainer={overlay}
							onVisibilityChange={setVisible}
						/>
					)}
				</div>
			);
		}

		return (
			<div
				ref={containerRef}
				{...{ [CONTAINER_ATTR]: "inline" }}
				// The script's host element inside its container: a flex column
				// that fills it, so the chat root fills the container.
				style={{
					display: visible ? "flex" : "none",
					flexDirection: "column",
					width: "100%",
					minHeight: 0,
				}}
			>
				<InlineChat
					ref={inlineRef}
					config={config}
					programmatic={programmatic}
					onVisibilityChange={setVisible}
					chatProps={defined({
						className,
						classNames: overrides?.classNames,
						headerActions: overrides?.headerActions,
						welcome: overrides?.welcome,
						// A React `welcome` is the card screen it always was.
						welcomeVariant: overrides?.welcome ? "cards" : undefined,
						allowAttachments: overrides?.allowAttachments,
					})}
				/>
			</div>
		);
	},
);

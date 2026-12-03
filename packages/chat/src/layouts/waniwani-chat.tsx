"use client";

import type { FrontendTrackingClient } from "@waniwani/core/tracking/frontend";
import {
	type ForwardedRef,
	forwardRef,
	type ReactNode,
	useCallback,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import type {
	ChatAppearance,
	ChatClassNames,
	ChatHandle,
	MenuAction,
	ShowToolCalls,
	VisitorIdInput,
	WelcomeConfig,
} from "../@types";
import { ComposerChat, type ComposerChatHandle } from "../embed/composer-chat";
import type {
	ComposerAppearance,
	DockChipsTrigger,
	DockClick,
	EmbedConfig,
	PanelLayout,
} from "../embed/config";
import { resolveConfig } from "../embed/config";
import { FloatingChat, type FloatingChatHandle } from "../embed/floating-chat";
import {
	fetchRemoteConfig,
	loadCachedConfig,
	saveCachedConfig,
} from "../embed/remote-config";
import { useVisibilityGate } from "../embed/use-pathname";
import { useSuggestions } from "../embed/use-suggestions";
import type { WidgetEvent } from "../embed/widget-events";
import { createWidgetEventEmitter } from "../embed/widget-events";
import { WidgetEventsProvider } from "../embed/widget-events-context";
import { useSuggestionIngest } from "../hooks/use-suggestion-ingest";
import type { Locale, LocaleMessageOverrides, MessageOverrides } from "../i18n";
import {
	createChatTrackClient,
	createNoopChatTrackClient,
} from "../lib/chat-track";
import { firePageView } from "../lib/page-view";
import { markConfigSource, setTimingMetadata } from "../lib/timing";
import { useBootTiming } from "../lib/timing-context";
import { applyVisitorId } from "../lib/visitor-context";
import { ChatEmbed } from "./chat-embed";

/**
 * Safety net so a stalled `/config` doesn't leave the chat surface blank
 * forever. After this, the chrome fades in with whatever we have
 * (programmatic overrides + defaults) even if the fetch is still pending.
 */
const READINESS_TIMEOUT_MS = 600;

/**
 * Per-page overrides for `WaniwaniChat`. The Waniwani dashboard is the
 * source of truth for the agent's display config; reach for these only
 * when you need a local tweak that doesn't justify cloning an agent.
 *
 * `welcome` (with a `ReactNode` icon) is the one field that cannot live
 * in the dashboard — it has to be passed here when used.
 */
export interface WaniwaniChatOverrides {
	/** Sticky header title. */
	title?: string;
	/**
	 * Force-hide the sticky header. Useful when the host page already provides
	 * its own chrome and a header would be redundant.
	 */
	hideHeader?: boolean;
	/**
	 * Controls rendered at the right end of the sticky header, after the New
	 * chat and history buttons, sharing their row and alignment. Shows the
	 * header when set, unless `hideHeader` is true.
	 */
	headerActions?: ReactNode;
	/** Greeting shown before the first user message. */
	welcomeMessage?: string;
	/** Rich welcome screen (icon, title, suggestion cards). Takes precedence over `welcomeMessage`. */
	welcome?: WelcomeConfig;
	/** Placeholder for the input field. */
	placeholder?: string;
	/** Initial suggestion chips. */
	suggestions?: string[];
	/** Persist conversations across reloads in IndexedDB. */
	enableThreadHistory?: boolean;
	/**
	 * How tool calls render: `true` (default) shows full request/response
	 * panels, `"titles-only"` shows a compact indicator with just the tool
	 * title, `false` hides tool calls entirely.
	 */
	showToolCalls?: ShowToolCalls;
	/**
	 * Text shown for a tool call, keyed by tool name. A tool with no entry
	 * shows its own title, or its name in words.
	 */
	toolLabels?: Record<string, string>;
	/** Enable file attachments in the input. */
	allowAttachments?: boolean;
	/**
	 * Theme preset (`light`/`dark`/`auto`) plus per-property overrides.
	 *
	 * ```tsx
	 * appearance={{ theme: "dark", variables: { primaryColor: "#ff6b6b" } }}
	 * ```
	 */
	appearance?: ChatAppearance;
	/** Per-slot class name overrides. See `ChatClassNames`. */
	classNames?: ChatClassNames;
	/** Chat API URL. Defaults to `https://app.waniwani.ai/api/mcp/chat`. */
	api?: string;
	/** Override the MCP server URL (rarely needed). */
	mcpServerUrl?: string;
	/**
	 * @deprecated Ignored. Every turn goes through `api`. Removed in 2.0.0.
	 */
	sessionApi?: string;
	/**
	 * AI transparency notice rendered under the input (EU AI Act compliance).
	 * String overrides the default wording; `false` hides it.
	 */
	disclaimer?: string | false;
	/** @internal Enterprise only: hides the "powered by Waniwani" logo. */
	hidePoweredBy?: boolean;
	/**
	 * UI language for built-in labels. One of `"en"`, `"fr"`, `"es"`.
	 * When omitted, the widget detects the locale from `<html lang>` /
	 * `navigator.language` and falls back to English.
	 */
	locale?: Locale;
	/**
	 * Per-key overrides on top of the resolved locale catalog. Lets you
	 * tweak individual built-in strings without contributing a full locale.
	 * Flat (applies to every locale) or keyed by locale.
	 */
	messages?: MessageOverrides | LocaleMessageOverrides;
	/**
	 * Opt out of the top-of-funnel `page.viewed` event fired once on mount.
	 * Defaults to `false` (the event fires). Set `true` on surfaces where a
	 * page view is meaningless and would pollute the customer's funnel — an
	 * already-authenticated app shell, an internal tool, a preview, etc.
	 */
	disablePageView?: boolean;

	// --- Surface: the same `mode` the script tag takes -----------------------

	/**
	 * How the chat renders. Same values as the script tag's `data-mode`.
	 *
	 * - `"inline"` (default): the full chat, in place, sized by your CSS.
	 * - `"composer"`: only the input (plus the channel's suggestion pills), in
	 *   place. The first message opens the chat panel over the page.
	 * - `"floating"`: a docked bar at the bottom of the viewport that opens the
	 *   chat panel. Renders nothing in place.
	 *
	 * The panel that `composer` and `floating` open renders at the end of
	 * `<body>`, so `--ww-*` CSS custom properties it should pick up go on
	 * `:root` (or `body`), not only on a wrapper around `WaniwaniChat`.
	 * `appearance.variables` reach it either way.
	 *
	 * `welcome`, `headerActions`, `classNames` and `allowAttachments` apply to
	 * `"inline"` only. `className` goes on the in-place composer wrapper in
	 * `"composer"` mode and is unused in `"floating"`. A change of `mode`
	 * remounts the chat.
	 */
	mode?: "inline" | "floating" | "composer";
	/**
	 * Presentation of the in-flow composer (`variant`, `size`,
	 * `showSuggestions`, `align`, `trigger`, `mobileTrigger`). `mode:
	 * "composer"` only. Same fields as the script's `data-composer-*`.
	 */
	composer?: ComposerAppearance;
	/**
	 * Shape of the panel the composer or the floating bar opens: `"modal"`
	 * (default, centered card) or `"sidebar"` (full-height column on the right
	 * edge). Phones show a full-screen sheet either way. `data-panel-layout`.
	 */
	panelLayout?: PanelLayout;
	/**
	 * Add a header button that moves the open panel between `modal` and
	 * `sidebar`. `data-panel-dockable`.
	 */
	panelDockable?: boolean;
	/**
	 * On phones, let the back gesture close the open panel.
	 * `data-panel-history`.
	 */
	panelHistory?: boolean;
	/**
	 * Text on the entry input of the composer or the floating bar. Overrides
	 * `placeholder` there only. `data-launcher-text`.
	 */
	launcherText?: string;
	/** Delay in ms before the floating bar appears. `data-appear-delay`. */
	appearDelay?: number;
	/**
	 * Slide the floating bar away at the bottom of the page. `false` keeps it
	 * pinned; a number hides it within that many px of the end.
	 * `data-hide-at-bottom`.
	 */
	hideAtBottom?: boolean | number;
	/** When the floating bar's chips show. `data-dock-chips-trigger`. */
	dockChipsTrigger?: DockChipsTrigger[];
	/** What a click on the floating bar does first. `data-dock-click`. */
	dockClick?: DockClick;
	/** `false` drops the floating bar's border glow. `data-dock-glow`. */
	dockGlow?: boolean;
	/** Write pointer position vars on the floating bar. `data-dock-pointer-vars`. */
	dockPointerVars?: boolean;
	/** Read-only floating bar input on phones. `data-dock-readonly-mobile`. */
	dockReadonlyMobile?: boolean;

	// --- Look of the chat itself, in every mode --------------------------------

	/** Send button glyph: `"up"` (default) or `"right"`. `data-send-icon`. */
	sendIcon?: "up" | "right";
	/**
	 * Where follow-up suggestions render: `"above-input"` (default) or
	 * `"after-message"`. `data-suggestions-position`.
	 */
	suggestionsPosition?: "above-input" | "after-message";
	/**
	 * Header menu entries, in order. When set, one menu replaces the New chat
	 * and thread history buttons. `data-menu`.
	 */
	menu?: MenuAction[];
	/** Ask before the menu's `restart` clears the conversation. `data-restart-confirm`. */
	restartConfirm?: boolean;
	/** `false` hides the copy/download toolbar above tables. `data-show-table-toolbar`. */
	showTableToolbar?: boolean;
}

/**
 * Hosted-tier Waniwani chat. The React counterpart to the `<script>` embed.
 *
 * Configure the agent (title, welcome message, suggestions, theme, tool
 * behavior) in the Waniwani dashboard — the component fetches that config
 * on mount. Pass a `wwp_...` token and the `channelId` of the agent, and
 * you're done.
 *
 * Forward a `ChatHandle` ref to drive the chat imperatively
 * (`sendMessage`, `sendMessageAndWait`, `reset`, `focus`, `messages`).
 *
 * Renders the full chat in place by default. `overrides.mode` picks the
 * script tag's other surfaces: `"composer"` (an input in place that opens
 * the chat panel on send) or `"floating"` (a docked bar).
 *
 * Use `overrides` only for per-page tweaks that don't justify a new agent,
 * or for the `welcome` field (which can't be serialized to the dashboard
 * because its `icon` is a `ReactNode`).
 *
 * If you are self-hosting the chat backend, use {@link ChatEmbed} instead.
 *
 * @example
 * ```tsx
 * import { useRef } from "react";
 * import { WaniwaniChat, type ChatHandle } from "@waniwani/chat";
 *
 * function MyPage() {
 *   const ref = useRef<ChatHandle>(null);
 *
 *   return (
 *     <>
 *       <WaniwaniChat
 *         ref={ref}
 *         token="wwp_..."
 *         channelId="51c3658a-..."
 *       />
 *       <button onClick={() => ref.current?.sendMessage("Show me pricing")}>
 *         Ask about pricing
 *       </button>
 *     </>
 *   );
 * }
 * ```
 */
export interface WaniwaniChatProps {
	/** Public token (`wwp_...`) from the Waniwani dashboard. */
	token: string;
	/** Agent channel ID — routes the conversation to the right agent. */
	channelId?: string;
	/**
	 * Override the anonymous visitor id the widget generates with one you
	 * already track (a PostHog / Amplitude / Segment distinct id, your own
	 * cookie, etc.). The chat sends it on every request, so Waniwani sessions
	 * and events correlate to the same visitor, and server-side MCP tools and
	 * flows read it back as `context.waniwani.visitorId`.
	 *
	 * A string, or a resolver that returns one — sync
	 * (`() => posthog.get_distinct_id()`) or async
	 * (`async () => (await sdk.ready()).id`), for analytics SDKs whose id is only
	 * ready after they bootstrap. Read live on each request, so updating it
	 * applies to the next message. A blank / failed result is ignored, keeping
	 * the auto-generated, `localStorage`-persisted id. Leave unset to always use
	 * the auto id.
	 */
	visitorId?: VisitorIdInput;
	/** Additional class names applied to the root element. */
	className?: string;
	/**
	 * Per-page overrides of dashboard-configured display fields. The
	 * dashboard is the source of truth; use this only when a local tweak
	 * doesn't justify a new agent, or to pass `welcome` (whose `icon`
	 * can't be serialized to the dashboard).
	 */
	overrides?: WaniwaniChatOverrides;
	/**
	 * Callback fired on chat lifecycle events (`chat.ready`, `message.sent`,
	 * `message.received`, `session.started`, `thread.changed`, `chat.error`,
	 * `suggestion.clicked`, `suggestions.shown`, `link.clicked`; `chat.opened`/`chat.closed` fire
	 * only in `composer` and `floating` mode). Every event carries the `mode`. Message events never include
	 * the message text. Use it to mirror widget activity into the host page's
	 * analytics. Exceptions thrown by the callback are swallowed and never
	 * break the chat.
	 */
	onEvent?: (event: WidgetEvent) => void;
}

const DEFAULT_API = "https://app.waniwani.ai/api/mcp/chat";

/** The chat handle without the tracking surface `useHostedHandle` adds. */
type InnerHandle = Omit<ChatHandle, "track" | "identify">;

export const WaniwaniChat = forwardRef<ChatHandle, WaniwaniChatProps>(
	function WaniwaniChat(props, ref) {
		const mode = props.overrides?.mode ?? "inline";
		if (mode === "composer" || mode === "floating") {
			// Keyed so a change of mode remounts cleanly: the two surfaces own
			// different DOM and different handles.
			return <SurfaceChat key={mode} {...props} mode={mode} ref={ref} />;
		}
		return <InlineWaniwaniChat {...props} ref={ref} />;
	},
);

/**
 * Host-page tracking client plus the imperative handle `WaniwaniChat`
 * exposes. Same public token and channel as the chat; the session id attaches
 * live once the first exchange assigns one.
 */
function useHostedHandle(
	ref: ForwardedRef<ChatHandle>,
	{
		api,
		token,
		channelId,
		inner,
	}: {
		api: string;
		token: string;
		channelId: string | undefined;
		/** Reads the live inner handle. Must only read refs. */
		inner: () => InnerHandle | null | undefined;
	},
): void {
	const trackClientRef = useRef<FrontendTrackingClient | null>(null);
	const innerRef = useRef(inner);
	innerRef.current = inner;

	useEffect(() => {
		if (!token) {
			return;
		}
		const client = createChatTrackClient({
			api,
			token,
			// Host-supplied `channelId` prop wins; a token-only mount reads the
			// server-resolved channel from the cached `/config`, same as
			// `getSource` below.
			channelId: () =>
				channelId ?? loadCachedConfig(api, token, channelId)?.channelId,
			getSource: () =>
				loadCachedConfig(api, token, channelId)?.source ?? undefined,
			getSessionId: () => innerRef.current()?.sessionId,
		});
		trackClientRef.current = client;
		return () => {
			trackClientRef.current = null;
			void client.shutdown();
		};
	}, [api, token, channelId]);

	useImperativeHandle(ref, (): ChatHandle => {
		const chat = () => innerRef.current();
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
			sendMessage: (text) => chat()?.sendMessage(text),
			sendMessageAndWait: (text) => {
				const c = chat();
				return c ? c.sendMessageAndWait(text) : Promise.resolve(undefined);
			},
			reset: () => chat()?.reset(),
			restart: () => chat()?.restart(),
			copyConversation: async () => (await chat()?.copyConversation()) ?? false,
			focus: () => chat()?.focus(),
			get messages() {
				return chat()?.messages ?? [];
			},
			get sessionId() {
				return chat()?.sessionId;
			},
			track,
			identify: (userId, traits) => trackClient().identify(userId, traits),
		};
	}, []);
}

/**
 * The `overrides` fields that map one to one onto `EmbedConfig`, shared by
 * every mode. Kept in one list so the inline path and the surface path never
 * drift on what a field means.
 */
export function overridesToConfig(
	overrides: WaniwaniChatOverrides | undefined,
): Partial<EmbedConfig> {
	if (!overrides) {
		return {};
	}
	return {
		mode: overrides.mode,
		api: overrides.api,
		mcpServerUrl: overrides.mcpServerUrl,
		title: overrides.title,
		hideHeader: overrides.hideHeader,
		welcomeMessage: overrides.welcomeMessage,
		placeholder: overrides.placeholder,
		suggestions: overrides.suggestions,
		enableThreadHistory: overrides.enableThreadHistory,
		showToolCalls: overrides.showToolCalls,
		toolLabels: overrides.toolLabels,
		appearance: overrides.appearance,
		disclaimer: overrides.disclaimer,
		hidePoweredBy: overrides.hidePoweredBy,
		locale: overrides.locale,
		messages: overrides.messages,
		disablePageView: overrides.disablePageView,
		composer: overrides.composer,
		panelLayout: overrides.panelLayout,
		panelDockable: overrides.panelDockable,
		panelHistory: overrides.panelHistory,
		launcherText: overrides.launcherText,
		appearDelay: overrides.appearDelay,
		hideAtBottom: overrides.hideAtBottom,
		dockChipsTrigger: overrides.dockChipsTrigger,
		dockClick: overrides.dockClick,
		dockGlow: overrides.dockGlow,
		dockPointerVars: overrides.dockPointerVars,
		dockReadonlyMobile: overrides.dockReadonlyMobile,
		sendIcon: overrides.sendIcon,
		suggestionsPosition: overrides.suggestionsPosition,
		menu: overrides.menu,
		restartConfirm: overrides.restartConfirm,
		showTableToolbar: overrides.showTableToolbar,
	};
}

/**
 * A stable key for the config-bearing overrides. `overrides` is usually an
 * object literal, so its identity changes on every render; keying the merge on
 * its content keeps the resolved config (and the effects keyed on it) from
 * churning. `messages` and `toolLabels` are plain data, so JSON is exact here;
 * `welcome`, `headerActions` and `classNames` are read separately and never
 * enter the key.
 */
function useOverridesConfig(
	overrides: WaniwaniChatOverrides | undefined,
): Partial<EmbedConfig> {
	const next = overridesToConfig(overrides);
	const key = JSON.stringify(next);
	const ref = useRef<{ key: string; value: Partial<EmbedConfig> }>({
		key,
		value: next,
	});
	if (ref.current.key !== key) {
		ref.current = { key, value: next };
	}
	return ref.current.value;
}

// ---------------------------------------------------------------------------
// mode: "composer" | "floating"
// ---------------------------------------------------------------------------

/**
 * The composer and the floating bar, through the same components the script
 * tag mounts (`ComposerChat`, `FloatingChat`). Only the mounting differs: the
 * script gives each a shadow root, React renders into the host's tree with
 * the global `styles.css`.
 */
const SurfaceChat = forwardRef<
	ChatHandle,
	WaniwaniChatProps & { mode: "composer" | "floating" }
>(function SurfaceChat(props, ref) {
	const { token, channelId, className, visitorId, overrides, onEvent, mode } =
		props;

	// The script seeds the visitor id once in `init()`; here it follows the
	// prop. A resolver applies when it settles, and a late result is dropped
	// after unmount or a change.
	useEffect(() => applyVisitorId(visitorId), [visitorId]);

	// `onEvent` is usually an inline arrow. A stable forwarder keeps it out of
	// the config, so a re-render never re-resolves the config for it.
	const onEventRef = useRef(onEvent);
	onEventRef.current = onEvent;
	const forwardEvent = useCallback((event: WidgetEvent) => {
		onEventRef.current?.(event);
	}, []);

	const fromOverrides = useOverridesConfig(overrides);
	const programmatic = useMemo<Partial<EmbedConfig>>(
		() => ({
			...fromOverrides,
			api: fromOverrides.api ?? DEFAULT_API,
			token,
			channelId,
			mode,
			onEvent: forwardEvent,
		}),
		[fromOverrides, token, channelId, mode, forwardEvent],
	);
	const config = useMemo(
		() => resolveConfig(programmatic, undefined, undefined),
		[programmatic],
	);

	// Body-level, click-through overlay, the same host `embed.ts` builds: the
	// panel (and the floating bar) are fixed to the viewport, so they must not
	// sit under a transformed ancestor in the host's markup, and the page must
	// stay interactive everywhere they are not. Created after mount, so a
	// server render never touches `document`.
	const [overlay, setOverlay] = useState<HTMLElement | null>(null);
	useEffect(() => {
		const node = document.createElement("div");
		node.setAttribute("data-waniwani-overlay", "");
		node.style.cssText =
			"position:fixed;inset:0;z-index:2147483000;pointer-events:none;";
		document.body.appendChild(node);
		setOverlay(node);
		return () => node.remove();
	}, []);

	const composerRef = useRef<ComposerChatHandle>(null);
	const floatingRef = useRef<FloatingChatHandle>(null);
	useHostedHandle(ref, {
		api: config.api ?? DEFAULT_API,
		token,
		channelId,
		inner: () => {
			const surface = composerRef.current ?? floatingRef.current;
			if (!surface) {
				return null;
			}
			return {
				sendMessage: surface.sendMessage,
				sendMessageAndWait: surface.sendMessageAndWait,
				reset: surface.reset,
				restart: surface.restart,
				copyConversation: surface.copyConversation,
				focus: surface.focus,
				messages: surface.getMessages(),
				sessionId: surface.getSessionId(),
			};
		},
	});

	// Per-URL gating collapses the in-flow wrapper, as `embed.ts` collapses its
	// container, so a gated page shows no empty box.
	const [visible, setVisible] = useState(true);

	if (!overlay) {
		return null;
	}

	if (mode === "floating") {
		return createPortal(
			<FloatingChat
				ref={floatingRef}
				config={config}
				programmatic={programmatic}
			/>,
			overlay,
		);
	}

	return (
		<div
			className={className}
			style={visible ? undefined : { display: "none" }}
		>
			<ComposerChat
				ref={composerRef}
				config={config}
				programmatic={programmatic}
				panelContainer={overlay}
				onVisibilityChange={setVisible}
			/>
		</div>
	);
});

// ---------------------------------------------------------------------------
// mode: "inline"
// ---------------------------------------------------------------------------

const InlineWaniwaniChat = forwardRef<ChatHandle, WaniwaniChatProps>(
	function InlineWaniwaniChat(props, ref) {
		const { token, channelId, className, visitorId, overrides, onEvent } =
			props;

		// The inner ChatEmbed handle; the ref we expose augments it with the
		// tracking surface (`track`, `identify`).
		const innerRef = useRef<ChatHandle>(null);

		// One emitter per mount. The session id getter reads through the chat
		// handle so events pick up the session id as soon as it exists.
		// The inline path is an in-page mount and reports "inline", matching the
		// `mode` tag on its chat requests and page.viewed events.
		const widgetEvents = useMemo(
			() =>
				createWidgetEventEmitter({
					mode: "inline",
					getSessionId: () => innerRef.current?.sessionId,
				}),
			[],
		);
		useEffect(() => {
			if (!onEvent) {
				return;
			}
			return widgetEvents.subscribe(onEvent);
		}, [onEvent, widgetEvents]);

		const fromOverrides = useOverridesConfig(overrides);
		const programmatic = useMemo<Partial<EmbedConfig>>(
			() => ({ ...fromOverrides, token, channelId }),
			[fromOverrides, token, channelId],
		);

		// Remote config is fetched once per (api, token) pair. Display fields
		// from the dashboard are merged below the programmatic overrides, so
		// any local override always wins.
		//
		// Initial state must match the server (no `window`) — reading
		// `sessionStorage` here would cause a hydration mismatch on the
		// cache-hit path. The cache is consulted in the `useEffect` below,
		// which runs immediately after hydration; a cache hit flips state
		// before the browser paints, so repeat visits still feel instant.
		const resolvedApi = overrides?.api ?? DEFAULT_API;

		const [remote, setRemote] = useState<Partial<EmbedConfig>>({});
		const [ready, setReady] = useState<boolean>(false);

		// `chat.ready` once the remote config has resolved.
		const readyEmittedRef = useRef(false);
		useEffect(() => {
			if (ready && !readyEmittedRef.current) {
				readyEmittedRef.current = true;
				widgetEvents.emit({ name: "chat.ready" });
			}
		}, [ready, widgetEvents]);

		// Top-of-funnel signal, fired once the channel's `/config` resolves so
		// the event carries the channel's source. Guarded once per page inside
		// `firePageView`; skippable via `overrides.disablePageView` on surfaces
		// where a landing event is noise.
		const disablePageView = overrides?.disablePageView;
		useEffect(() => {
			if (!token) {
				setReady(true);
				return;
			}
			// Host-supplied `channelId` prop wins over the server-resolved one,
			// matching the `resolveConfig` merge order; a token-only mount falls
			// back to the channel `/config` resolves from the bearer token so
			// ingest can attribute the event.
			const pageView = (remote: Partial<EmbedConfig>) => {
				if (disablePageView) {
					return;
				}
				void firePageView({
					api: resolvedApi,
					token,
					channelId: channelId ?? remote.channelId,
					mode: "inline",
					source: remote.source,
				});
			};
			const cached = loadCachedConfig(resolvedApi, token, channelId);
			if (cached) {
				setRemote(cached);
				markConfigSource("cache");
				setTimingMetadata(cached.metadata);
				setReady(true);
				pageView(cached);
			}
			const controller = new AbortController();
			const safety = setTimeout(() => {
				markConfigSource("timeout");
				setReady(true);
			}, READINESS_TIMEOUT_MS);
			void fetchRemoteConfig(resolvedApi, token, controller.signal, channelId)
				.then((r) => {
					if (controller.signal.aborted) {
						return;
					}
					if (Object.keys(r).length > 0) {
						saveCachedConfig(resolvedApi, token, channelId, r);
						setRemote(r);
					}
					markConfigSource("remote");
					setReady(true);
					pageView(r);
				})
				.catch((err) => {
					console.error("[Waniwani] Remote config fetch failed:", err);
					setReady(true);
				})
				.finally(() => clearTimeout(safety));
			return () => {
				controller.abort();
				clearTimeout(safety);
			};
		}, [resolvedApi, token, channelId, disablePageView]);

		const config = useMemo(
			() => resolveConfig(programmatic, remote, undefined),
			[programmatic, remote],
		);

		// The page and channel rungs for this URL; ids ride along for click
		// attribution. Memoized inside the hook — the pill row keys an effect
		// on this object's identity.
		const suggestions = useSuggestions(config);

		// Record every suggestion click and every rendered pill set server-side,
		// attributed to the authored prompts involved. Same signal the script
		// embeds record, so a React host is not a blind spot in the funnel.
		useSuggestionIngest({
			widgetEvents,
			api: config.api ?? resolvedApi,
			token: config.token ?? token,
			channelId: config.channelId ?? channelId,
			source: config.source,
			mode: "inline",
			pagePrompts: suggestions.page,
			getSessionId: () => innerRef.current?.sessionId,
		});

		useHostedHandle(ref, {
			api: resolvedApi,
			token,
			channelId,
			inner: () => innerRef.current,
		});

		// Per-URL gating. When the channel's `visibility` rules hide this path,
		// render nothing (no leftover box) — correct for a `<WaniwaniChat>` placed
		// in a shared layout. Held until `ready` so a hidden page never flashes;
		// re-evaluates on SPA route changes.
		const visible = useVisibilityGate(config.visibility, ready);

		useBootTiming({
			api: config.api ?? resolvedApi,
			token: config.token ?? token,
			channelId: config.channelId ?? channelId,
			mode: "inline",
			paintMark: "chatVisible",
			painted: ready && visible,
		});

		// `mode` tags every chat request with the embed surface so server-logged
		// chat events carry it in `properties.mode`, matching `page.viewed`.
		// This path is the in-page mount, so it reports "inline".
		const body: Record<string, unknown> = { mode: "inline" };
		if (config.mcpServerUrl) {
			body.mcpServerUrl = config.mcpServerUrl;
		}
		if (config.channelId) {
			body.channelId = config.channelId;
		}

		if (!visible) {
			return null;
		}

		return (
			<WidgetEventsProvider value={widgetEvents}>
				<ChatEmbed
					ref={innerRef}
					api={config.api ?? DEFAULT_API}
					headers={{ Authorization: `Bearer ${config.token}` }}
					visitorId={visitorId}
					skipRemoteConfig
					body={body}
					appearance={config.appearance}
					classNames={overrides?.classNames}
					title={config.title}
					hideHeader={config.hideHeader}
					headerActions={overrides?.headerActions}
					welcomeMessage={config.welcomeMessage}
					welcome={overrides?.welcome}
					placeholder={config.placeholder}
					suggestions={suggestions}
					enableThreadHistory={config.enableThreadHistory}
					showToolCalls={config.showToolCalls}
					toolLabels={config.toolLabels}
					disclaimer={config.disclaimer}
					hidePoweredBy={config.hidePoweredBy}
					documentUpload={config.documentUpload}
					suggestionsPosition={config.suggestionsPosition}
					sendIcon={config.sendIcon}
					showTableToolbar={config.showTableToolbar}
					menu={config.menu}
					restartConfirm={config.restartConfirm}
					allowAttachments={overrides?.allowAttachments}
					locale={config.locale}
					messages={overrides?.messages}
					className={className}
					initializing={!ready}
				/>
			</WidgetEventsProvider>
		);
	},
);

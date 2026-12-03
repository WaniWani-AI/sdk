// ============================================================================
// What a chat mount starts besides the chat itself.
//
// `init()` and `WaniwaniChat` both call these, so WebMCP, the agent beacon and
// the host-page tracking client start the same way from the script tag and
// from React.
// ============================================================================

import type { FrontendTrackingClient } from "@waniwani/core/tracking/frontend";
import {
	createChatTrackClient,
	createNoopChatTrackClient,
} from "../lib/chat-track";
import { startAgentBeacon } from "./agent-beacon";
import type { EmbedConfig } from "./config";
import { loadCachedConfig } from "./remote-config";
import { startWebMcp, type WebMcpHandle } from "./webmcp-bootstrap";

export interface EmbedServices {
	destroy: () => void;
}

/**
 * WebMCP (the site's tools, published to a browsing agent on the page) and the
 * agent beacon. Independent of the chat surface: both run with `mode: "off"`
 * too. Neither throws; a failure is logged and the chat still mounts.
 */
export function startEmbedServices(
	config: EmbedConfig,
	options: { webMcpShadow?: boolean } = {},
): EmbedServices {
	let webmcp: WebMcpHandle | null = null;
	try {
		webmcp = startWebMcp(config, { shadow: options.webMcpShadow });
	} catch (error) {
		console.error("[Waniwani] WebMCP setup failed", error);
	}

	let beacon: { stop: () => void } | null = null;
	if (config.agentBeacon === true && config.token) {
		try {
			beacon = startAgentBeacon({
				api: config.api ?? "",
				token: config.token,
			});
		} catch (error) {
			console.error("[Waniwani] Agent beacon setup failed", error);
		}
	}

	return {
		destroy: () => {
			webmcp?.destroy();
			beacon?.stop();
		},
	};
}

/**
 * Host-page tracking on the same public token and channel as the chat. The
 * session id attaches live once the first exchange assigns one; a token-only
 * mount reads the server-resolved channel from the cached `/config`.
 */
export function createEmbedTrackClient(
	config: Pick<EmbedConfig, "api" | "token" | "channelId">,
	getSessionId: () => string | undefined,
	noTokenReason: string,
): FrontendTrackingClient {
	const api = config.api ?? "";
	const token = config.token;
	if (!token) {
		return createNoopChatTrackClient(noTokenReason);
	}
	return createChatTrackClient({
		api,
		token,
		channelId: () =>
			config.channelId ??
			loadCachedConfig(api, token, config.channelId)?.channelId,
		getSource: () =>
			loadCachedConfig(api, token, config.channelId)?.source ?? undefined,
		getSessionId,
	});
}

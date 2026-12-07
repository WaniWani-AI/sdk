// The contract between embed.js and embed-markdown.js. embed.js puts a bridge
// on `window` under a key that carries the chat version, then adds
// embed-markdown.js. That bundle takes React from the bridge (see
// shims/bridge-react.cjs), so the page runs one React, and hands the markdown
// renderer back through `register`. The version in the key keeps two chat
// versions on one page from mixing their React copies.
//
// No React import here: embed-markdown.js includes this module, and its
// `react` resolves back to the bridge.

import type { Streamdown } from "streamdown";

declare const __WANIWANI_CHAT_VERSION__: string;

export type StreamdownComponent = typeof Streamdown;

export interface MarkdownBridge {
	react: unknown;
	jsxRuntime: unknown;
	register: (renderer: { Streamdown: StreamdownComponent }) => void;
}

export const MARKDOWN_BRIDGE_KEY = `__waniwaniChatMarkdown@${
	typeof __WANIWANI_CHAT_VERSION__ === "string"
		? __WANIWANI_CHAT_VERSION__
		: "0.0.0"
}`;

export const MARKDOWN_FILE = "embed-markdown.js";

export function readMarkdownBridge(): MarkdownBridge {
	const bridge = Reflect.get(globalThis, MARKDOWN_BRIDGE_KEY) as
		| MarkdownBridge
		| undefined;
	if (!bridge) {
		throw new Error(
			`[Waniwani] ${MARKDOWN_FILE} runs only when embed.js of the same version adds it.`,
		);
	}
	return bridge;
}

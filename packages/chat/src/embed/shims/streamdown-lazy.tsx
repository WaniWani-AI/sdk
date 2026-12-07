// `streamdown` in the embed IIFE (tsup.config.ts aliases it here). The real
// renderer and its markdown stack ship in embed-markdown.js; until that file
// has loaded, a reply shows as plain text with its line breaks kept. The
// visitor's first move toward the chat starts the load (chat-intent.ts). A
// text with markdown in it, such as a restored reply, starts it on mount too.
// Plain text, such as most welcome messages, looks the same without the
// renderer, so it does not.

import { createElement, useEffect, useSyncExternalStore } from "react";
import type { StreamdownProps } from "streamdown";
import { cn } from "../../lib/utils";
import type { StreamdownComponent } from "../markdown-bridge";
import {
	getMarkdownRenderer,
	loadMarkdownRenderer,
	subscribeMarkdownRenderer,
} from "../markdown-loader";

// Syntax the plain-text fallback can't show: emphasis, code, headings, quotes,
// links and images, tables, strikethrough, lists, and bare URLs (autolinked).
const MARKDOWN_SYNTAX =
	/[*_`#>[\]|~]|^\s*(?:[-+]|\d+[.)])\s|https?:\/\/|www\./m;

function needsRenderer(children: StreamdownProps["children"]): boolean {
	return typeof children !== "string" || MARKDOWN_SYNTAX.test(children);
}

function LazyStreamdown(props: StreamdownProps) {
	const Renderer = useSyncExternalStore(
		subscribeMarkdownRenderer,
		getMarkdownRenderer,
		getMarkdownRenderer,
	);

	const markdown = needsRenderer(props.children);
	useEffect(() => {
		if (!Renderer && markdown) {
			loadMarkdownRenderer();
		}
	}, [Renderer, markdown]);

	if (Renderer) {
		return createElement(Renderer, props);
	}
	return (
		<div
			className={cn("ww:whitespace-pre-wrap", props.className)}
			data-markdown="pending"
		>
			{props.children}
		</div>
	);
}

export const Streamdown = LazyStreamdown as unknown as StreamdownComponent;

// `streamdown` in the embed IIFE (tsup.config.ts aliases it here). The real
// renderer and its markdown stack ship in embed-markdown.js; until that file
// has loaded, a reply shows as plain text with its line breaks kept. Mounting
// the first reply, or a restored conversation, starts the load.

import { createElement, useEffect, useSyncExternalStore } from "react";
import type { StreamdownProps } from "streamdown";
import { cn } from "../../lib/utils";
import type { StreamdownComponent } from "../markdown-bridge";
import {
	getMarkdownRenderer,
	loadMarkdownRenderer,
	subscribeMarkdownRenderer,
} from "../markdown-loader";

function LazyStreamdown(props: StreamdownProps) {
	const Renderer = useSyncExternalStore(
		subscribeMarkdownRenderer,
		getMarkdownRenderer,
		getMarkdownRenderer,
	);

	useEffect(() => {
		if (!Renderer) {
			loadMarkdownRenderer();
		}
	}, [Renderer]);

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

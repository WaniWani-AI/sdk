// Loads embed-markdown.js, the markdown renderer that embed.js leaves out to
// stay small. embed.ts starts the load on the visitor's first move toward the
// chat (chat-intent.ts), and a reply that mounts first starts it too. Until
// the file arrives, replies render as plain text (shims/streamdown-lazy.tsx).
// The file sits next to embed.js: same jsDelivr version folder, or the same
// folder on a self-hosted install.

import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import {
	MARKDOWN_BRIDGE_KEY,
	MARKDOWN_FILE,
	type MarkdownBridge,
	type StreamdownComponent,
} from "./markdown-bridge";

let source: { src: string; nonce: string } | null = null;
let renderer: StreamdownComponent | null = null;
let loading = false;
// A blocked file would otherwise retry on every new message.
const MAX_ATTEMPTS = 3;
let attempts = 0;
const listeners = new Set<() => void>();

/** Points the loader at the folder `script` was served from. */
export function setMarkdownSource(script: HTMLScriptElement | null): void {
	if (!script?.src) {
		source = null;
		return;
	}
	try {
		source = {
			src: new URL(MARKDOWN_FILE, script.src).href,
			nonce: script.nonce ?? "",
		};
	} catch {
		source = null;
	}
}

export function getMarkdownRenderer(): StreamdownComponent | null {
	return renderer;
}

export function subscribeMarkdownRenderer(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** Adds embed-markdown.js to the page once. A failed load runs again, up to three tries. */
export function loadMarkdownRenderer(): void {
	if (
		renderer ||
		loading ||
		attempts >= MAX_ATTEMPTS ||
		!source ||
		typeof document === "undefined"
	) {
		return;
	}
	loading = true;
	attempts += 1;
	const bridge: MarkdownBridge = {
		react: React,
		jsxRuntime,
		register: ({ Streamdown }) => {
			renderer = Streamdown;
			for (const listener of listeners) {
				listener();
			}
		},
	};
	Reflect.set(globalThis, MARKDOWN_BRIDGE_KEY, bridge);

	const script = document.createElement("script");
	script.src = source.src;
	script.async = true;
	if (source.nonce) {
		script.nonce = source.nonce;
	}
	script.addEventListener("load", () => {
		loading = false;
		script.remove();
	});
	script.addEventListener("error", () => {
		loading = false;
		script.remove();
	});
	(document.head ?? document.documentElement).appendChild(script);
}

/** Test hook: back to the state before any load. */
export function resetMarkdownLoaderForTest(): void {
	renderer = null;
	loading = false;
	attempts = 0;
	source = null;
	listeners.clear();
	Reflect.deleteProperty(globalThis, MARKDOWN_BRIDGE_KEY);
}

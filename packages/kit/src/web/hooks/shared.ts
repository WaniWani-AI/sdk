/** Types and helpers every hook module shares. */

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { useSyncExternalStore } from "react";
import type { Store } from "../bridge.js";
import { Host } from "../host.js";

export type UnknownObject = Record<string, unknown>;
export type DisplayMode = "pip" | "inline" | "fullscreen" | "modal";
/** The display modes a widget can ask for. A modal is opened with `useRequestModal`. */
export type RequestDisplayMode = Exclude<DisplayMode, "modal">;
export type Theme = "light" | "dark";
export type DeviceType = "mobile" | "tablet" | "desktop" | "unknown";
export type SafeAreaInsets = { top: number; right: number; bottom: number; left: number };
export type SafeArea = { insets: SafeAreaInsets };
export type UserAgent = {
	device: { type: DeviceType };
	capabilities: { hover: boolean; touch: boolean };
};
export type LayoutState = { theme: Theme; maxHeight: number | undefined; safeArea: SafeArea };
export type UserState = { locale: string; userAgent: UserAgent };
export type CallToolArgs = Record<string, unknown> | null;
export type CallToolResponse = {
	content: CallToolResult["content"];
	structuredContent: NonNullable<CallToolResult["structuredContent"]>;
	isError: NonNullable<CallToolResult["isError"]>;
	meta?: CallToolResult["_meta"];
};
export type { FileMetadata } from "../host.js";
export type UploadFileOptions = { library?: boolean };
export type RequestModalOptions = {
	title?: string;
	params?: Record<string, unknown>;
	template?: string;
	anchor?: { top?: number; left?: number; width?: number; height?: number };
};
/** `redirectUrl: false` stops ChatGPT appending its `?redirectUrl=` to the link. */
export type OpenExternalOptions = { redirectUrl?: false };
/** `scrollToBottom` is read by ChatGPT only. */
export type SendFollowUpMessageOptions = { scrollToBottom?: boolean };
export type RequestSizeOptions = { width?: number; height?: number };
export type DownloadParams = { contents: unknown[] };
export type DownloadResult = { isError?: boolean };

export function useStore<T>(store: Store<T>): T {
	return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

export function host(): Host {
	return Host.get();
}

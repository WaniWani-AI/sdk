/**
 * The widget-side API.
 *
 * A component gets its data from `useWidget(widget)`, typed straight off the
 * widget's own `data` schema. There is no generated helpers file and no server
 * type import, so a widget cannot drift from its contract.
 *
 * Every widget speaks the MCP Apps protocol to its host. In ChatGPT, the actions
 * ChatGPT implements on `window.openai` go through that instead (see
 * `./web/host.ts`).
 */

import {
	type UseWaniwaniOptions,
	useWaniwani as useWaniwaniCore,
	type WaniwaniWidget,
} from "@waniwani/sdk/mcp/react";
import type { Infer, Shape, WidgetDefinition } from "./index.js";
import { useToolInfo, useToolResponseMetadata } from "./web/hooks.js";

export type { WaniwaniWidget } from "@waniwani/sdk/mcp/react";
export type { Infer, Shape, WidgetDefinition } from "./index.js";
export { defineWidget } from "./index.js";
export { DataLLM } from "./web/data-llm.js";
export type {
	CallToolArgs,
	CallToolResponse,
	DisplayMode,
	FileMetadata,
	LayoutState,
	OpenExternalOptions,
	RequestDisplayMode,
	RequestModalOptions,
	SafeArea,
	SendFollowUpMessageOptions,
	Theme,
	UserAgent,
	UserState,
} from "./web/hooks.js";
export {
	getServerUrl,
	useCallTool,
	useDisplayMode,
	useDownload,
	useFiles,
	useLayout,
	useOpenExternal,
	useRequestClose,
	useRequestModal,
	useRequestSize,
	useSendFollowUpMessage,
	useServerUrl,
	useSetOpenInAppUrl,
	useToolResponseMetadata,
	useUser,
	/** Per-widget state that survives re-renders and is handed back to the host. */
	useWidgetState,
} from "./web/hooks.js";
export { NotSupportedError } from "./web/host.js";
export { mountView, mountWidget } from "./web/mount.js";

export type UseWidgetResult<S extends Shape> = {
	/**
	 * The widget's data. Present as soon as the host has the tool input, which
	 * on most hosts is before the server responds — so render optimistically.
	 */
	data: Infer<S> | undefined;
	/** The host is still streaming the tool call. */
	isLoading: boolean;
	/** The server has responded and `data` is final. */
	isReady: boolean;
};

/**
 * Read this widget's data.
 *
 * @param _widget the widget contract, passed for type inference only
 */
export function useWidget<S extends Shape>(_widget: WidgetDefinition<S>): UseWidgetResult<S> {
	const info = useToolInfo();
	const data = (info.output ?? info.input) as Infer<S> | undefined;

	return {
		data,
		isLoading: !info.isSuccess,
		isReady: info.isSuccess,
	};
}

/**
 * Track events from this widget. Reads the tracking config the server put on
 * the tool result, so it takes no setup: call it bare.
 */
export function useWaniwani(options: WidgetWaniwaniOptions = {}): WaniwaniWidget {
	const toolResponseMetadata = useToolResponseMetadata();
	return useWaniwaniCore({ ...options, toolResponseMetadata });
}

/**
 * The core hook's options minus the two this one supplies: the endpoint and the
 * tool result's `_meta`, both read from the result the server sent.
 */
export type WidgetWaniwaniOptions = Omit<
	Extract<UseWaniwaniOptions, { endpoint?: undefined }>,
	"endpoint" | "toolResponseMetadata"
>;

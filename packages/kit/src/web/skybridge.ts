/**
 * `skybridge/web`, answered by the kit's own widget runtime.
 *
 * The kit's Vite plugin resolves every `skybridge/web` import in a widget
 * bundle here: a widget that reads `useToolInfo()` directly, and the SDK's
 * `@waniwani/sdk/mcp/react/skybridge` adapter. Both keep working with no code
 * change and share the one host connection the rest of the widget uses.
 *
 * @deprecated Import from `@waniwani/kit/web` instead: `useToolResponseMetadata`
 * for `useToolInfo().responseMetadata`, `useWaniwani` for the SDK's adapter.
 */

export { DataLLM } from "./data-llm.js";
export {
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
	useSetOpenInAppUrl,
	useToolInfo,
	useUser,
	useWidgetState as useViewState,
} from "./hooks.js";
export { NotSupportedError, VIEW_CONTEXT_KEY } from "./host.js";
export { mountView } from "./mount.js";

/** The event ChatGPT fires on `window` when a `window.openai` value changes. */
export const SET_GLOBALS_EVENT_TYPE = "openai:set_globals";

/** The event ChatGPT fires on `window` when a tool called from the widget answers. */
export const TOOL_RESPONSE_EVENT_TYPE = "openai:tool_response";

/**
 * The names 1.x widget code could import from `skybridge/web` that the kit's
 * runtime does not serve. Importing one fails the widget build, which names it;
 * the kit 1 → 2 migration names what replaces each.
 */
export const GONE = [
	"AppsSdkBridge",
	"McpAppBridge",
	"SetGlobalsEvent",
	"createStore",
	"generateHelpers",
	"getAdaptor",
	"useAppsSdkContext",
	"useHostContext",
	"useHostInfo",
	"useMcpAppContext",
	"useRegisterViewTool",
] as const;

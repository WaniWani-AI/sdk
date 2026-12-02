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
export { NotSupportedError } from "./host.js";
export { mountView } from "./mount.js";

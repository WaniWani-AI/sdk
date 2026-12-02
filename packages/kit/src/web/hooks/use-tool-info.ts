import { host, type UnknownObject, useStore } from "./shared.js";

/**
 * The tool call that produced this widget: its input, as soon as the host has
 * it, then the result's `structuredContent` and `_meta`.
 */
export function useToolInfo() {
	const input = useStore(host().stores.toolInput);
	const output = useStore(host().stores.toolOutput) as UnknownObject | null;
	const responseMetadata = useStore(host().stores.toolResponseMetadata) as UnknownObject | null;
	const status = output === null && responseMetadata === null ? "pending" : "success";
	return {
		input: input ?? undefined,
		status,
		isIdle: false,
		isPending: status === "pending",
		isSuccess: status === "success",
		output,
		responseMetadata,
	} as const;
}

export function useToolResponseMetadata(): UnknownObject | null {
	return useStore(host().stores.toolResponseMetadata) as UnknownObject | null;
}

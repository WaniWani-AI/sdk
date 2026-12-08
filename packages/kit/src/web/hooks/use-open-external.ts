import { useCallback } from "react";
import { host, type OpenExternalOptions } from "./shared.js";

export function useOpenExternal() {
	return useCallback(
		(href: string, options?: OpenExternalOptions) => host().openExternal(href, options),
		[],
	);
}

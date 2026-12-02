import { useCallback } from "react";
import { type DisplayMode, host, type RequestDisplayMode, useStore } from "./shared.js";

export function useDisplayMode() {
	const displayMode = useStore(host().stores.displayMode) as DisplayMode;
	const setDisplayMode = useCallback(
		(mode: RequestDisplayMode) =>
			host().requestDisplayMode(mode) as Promise<{ mode: RequestDisplayMode }>,
		[],
	);
	return [displayMode, setDisplayMode] as const;
}

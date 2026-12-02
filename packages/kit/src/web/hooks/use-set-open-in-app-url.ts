import { useCallback } from "react";
import { host } from "./shared.js";

export function useSetOpenInAppUrl() {
	return useCallback((href: string) => host().setOpenInAppUrl(href), []);
}

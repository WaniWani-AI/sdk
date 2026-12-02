import { useCallback } from "react";
import { host } from "./shared.js";

export function useRequestClose() {
	return useCallback(() => host().requestClose(), []);
}

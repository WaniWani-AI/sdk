import { useCallback } from "react";
import { host, type RequestSizeOptions } from "./shared.js";

export function useRequestSize() {
	return useCallback((size: RequestSizeOptions) => host().requestSize(size), []);
}

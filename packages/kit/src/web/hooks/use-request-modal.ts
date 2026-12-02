import { useCallback } from "react";
import { host, type RequestModalOptions, useStore } from "./shared.js";

/**
 * Open this widget in a modal. ChatGPT renders the modal itself; other hosts
 * get an overlay drawn inside the widget's own frame.
 */
export function useRequestModal() {
	const display = useStore(host().stores.display);
	const open = useCallback((options: RequestModalOptions) => host().openModal(options), []);
	return {
		isOpen: display.mode === "modal",
		params: display.params as Record<string, unknown> | undefined,
		open,
	};
}

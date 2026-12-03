import { type RefObject, useEffect, useRef } from "react";

/**
 * Close the open chat panel when the visitor presses anywhere outside it,
 * as the floating bar's and the composer's panels do in both layouts.
 *
 * The overlay that holds the panel is click-through (`pointer-events: none`),
 * so the press lands on the host page and goes on to do what it does there (a
 * link still navigates). The listener sits on the document in the capture
 * phase, so a host handler that stops propagation can't swallow it, and reads
 * `composedPath()`, so a press inside the panel's shadow root (the script) or
 * inside a portal (React) counts as inside. A press inside an iframe in the
 * panel (an MCP app) never reaches this document, so it never closes it.
 */
export function useOutsideDismiss(
	active: boolean,
	panelRef: RefObject<HTMLElement | null>,
	onDismiss: () => void,
): void {
	const onDismissRef = useRef(onDismiss);
	onDismissRef.current = onDismiss;

	useEffect(() => {
		if (!active || typeof document === "undefined") {
			return;
		}
		const onPointerDown = (event: Event) => {
			const panel = panelRef.current;
			if (!panel || event.composedPath().includes(panel)) {
				return;
			}
			onDismissRef.current();
		};
		document.addEventListener("pointerdown", onPointerDown, true);
		return () => {
			document.removeEventListener("pointerdown", onPointerDown, true);
		};
	}, [active, panelRef]);
}

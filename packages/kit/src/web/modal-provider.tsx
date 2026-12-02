/**
 * The overlay `useRequestModal` draws on hosts that have no modal of their own:
 * the widget, centred over a backdrop, closed by Escape or a click outside it.
 */

import { type ReactNode, useEffect, useSyncExternalStore } from "react";
import { Host } from "./host.js";

const MODAL_STYLES = `
.sb-modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  z-index: 9998;
}
.sb-modal-container {
  border-radius: 12px;
  position: fixed;
  inset: 0;
  margin: auto;
  width: fit-content;
  height: fit-content;
  background: white;
  z-index: 9999;
}
`;

export function ModalProvider({ children }: { children: ReactNode }) {
	const host = Host.get();
	const { mode } = useSyncExternalStore(
		host.stores.display.subscribe,
		host.stores.display.getSnapshot,
	);
	const isOpen = mode === "modal";

	useEffect(() => {
		if (!isOpen) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") host.closeModal();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [isOpen, host]);

	return (
		<>
			<style>{MODAL_STYLES}</style>
			{isOpen && (
				// biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it too, handled above
				<div
					role="dialog"
					className="sb-modal-backdrop"
					onClick={(event) => {
						if (event.target === event.currentTarget) host.closeModal();
					}}
				/>
			)}
			<div className={isOpen ? "sb-modal-container" : undefined}>{children}</div>
		</>
	);
}

/**
 * Mount a widget into the `#root` its HTML provides, in `StrictMode`, inside the
 * modal overlay of `./modal-provider.tsx`.
 */

import { type ComponentType, createElement, type ReactNode, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";

let root: Root | null = null;

/** Mount an element. Each widget bundle calls this, or `mountWidget`, once. */
export function mountView(component: ReactNode): void {
	const element = document.getElementById("root");
	if (!element) throw new Error("Root element not found");
	root ??= createRoot(element);
	const mounted = root;
	// Loaded on demand, as its own chunk, and the widget renders once it is in.
	void (async () => {
		let app = component;
		if (window.skybridge?.hostType === "mcp-app") {
			const { ModalProvider } = await import("./modal-provider.js");
			app = createElement(ModalProvider, null, component);
		}
		mounted.render(<StrictMode>{app}</StrictMode>);
	})();
}

/** Mount a widget's default-exported component. */
export function mountWidget(Component: ComponentType): void {
	mountView(<Component />);
}

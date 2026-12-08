import { host, type LayoutState, type SafeArea, type Theme, useStore } from "./shared.js";

export function useLayout(): LayoutState {
	const theme = useStore(host().stores.theme) as Theme;
	const maxHeight = useStore(host().stores.maxHeight);
	const safeArea = useStore(host().stores.safeArea) as SafeArea;
	return { theme, maxHeight, safeArea };
}

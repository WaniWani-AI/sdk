export function useServerUrl(): string {
	return typeof window === "undefined" ? "" : (window.skybridge?.serverUrl ?? "");
}

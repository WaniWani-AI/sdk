/**
 * The URL of the server that serves this widget, for a `fetch()` to one of the
 * app's own endpoints or an asset URL. Empty outside the widget HTML.
 *
 * A plain function, so code outside a React component can call it too.
 */
export function getServerUrl(): string {
	return typeof window === "undefined" ? "" : (window.waniwani?.serverUrl ?? "");
}

/** `getServerUrl()`, as a hook. */
export function useServerUrl(): string {
	return getServerUrl();
}

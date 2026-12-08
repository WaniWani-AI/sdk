/**
 * The HTML a widget resource serves: a global that tells the bundle where its
 * server is, a mount point, and a link to the bundle on that server. Nothing is
 * inlined, so a host that caches the resource still gets the current bundle.
 */

const ESCAPES: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
	"'": "&#x27;",
	"`": "&#x60;",
	"=": "&#x3D;",
};

/** HTML-escape a value placed inside an attribute or a string literal. */
function escapeHtml(value: string): string {
	return value.replace(/[&<>"'`=]/g, (char) => ESCAPES[char] ?? char);
}

/**
 * First in every widget document. A host that writes the HTML into its iframe
 * with `document.write` renders a document with no doctype in quirks mode, where
 * it fills the viewport and the widget reports the iframe's height.
 */
const DOCTYPE = "<!doctype html>";

/**
 * The page global the bundle reads its server URL from. Its name is the one
 * every widget bundle already deployed reads, and widget code written against
 * the documented `window.skybridge.serverUrl` reads it too; `useServerUrl()`
 * from `@waniwani/kit/web` is the way to read it in new code.
 */
function globals(serverUrl: string): string {
	return `<script type="module">window.skybridge = { hostType: "mcp-app", serverUrl: "${escapeHtml(serverUrl)}" };</script>`;
}

export function productionHtml({
	serverUrl,
	viewFile,
	styleFile,
}: {
	serverUrl: string;
	viewFile: string;
	styleFile: string;
}): string {
	const url = escapeHtml(serverUrl);
	return `${DOCTYPE}
${globals(serverUrl)}
<div id="root"></div>
<script type="module">
  import('${url}/assets/${escapeHtml(viewFile)}');
</script>
<link rel="stylesheet" crossorigin href="${url}/assets/${escapeHtml(styleFile)}" />`;
}

/**
 * In development the bundle comes from the Vite server inside the app's own
 * Express server, with React Fast Refresh installed before it.
 */
export function developmentHtml({
	serverUrl,
	viewName,
}: {
	serverUrl: string;
	viewName: string;
}): string {
	const url = escapeHtml(serverUrl);
	return `${DOCTYPE}
${globals(serverUrl)}
<script type="module">
  import { injectIntoGlobalHook } from "${url}/assets/@react-refresh";
  injectIntoGlobalHook(window); window.$RefreshReg$ = () => {};
  window.$RefreshSig$ = () => (type) => type;
  window.__vite_plugin_react_preamble_installed__ = true;
</script>
<script type="module" src="${url}/@vite/client"></script>
<div id="root"></div>
<script type="module" id="dev-view-entry">
  import('${url}/_waniwani/view/${escapeHtml(viewName)}');
</script>`;
}

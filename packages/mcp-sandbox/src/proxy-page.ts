/**
 * The sandbox proxy page: the outer frame of a widget on `sandbox.waniwani.tools`.
 *
 * The chat (the host) points an iframe at this page. The page announces itself
 * with `ui/notifications/sandbox-proxy-ready`, waits for
 * `ui/notifications/sandbox-resource-ready { html, sandbox }` from its parent,
 * writes the widget HTML into an inner `srcdoc` frame, then relays JSON-RPC
 * both ways between the host and the widget. The README of this package
 * explains why there are two frames.
 *
 * The script and its two-message handshake come from the proxy page of the
 * AI SDK renderer work in this repo. One change: the inner frame keeps only
 * the sandbox tokens in {@link INNER_FRAME_SANDBOX_TOKENS}, whatever the
 * parent asks for, so the widget never runs with `allow-same-origin` on this
 * host.
 */

export const PROXY_READY_METHOD = "ui/notifications/sandbox-proxy-ready";
export const RESOURCE_READY_METHOD = "ui/notifications/sandbox-resource-ready";

/**
 * The host listens from a React effect, which can run after the proxy page has
 * loaded, so one announcement can land before anyone listens. The page repeats
 * it until the widget is written, for at most 50 times 100 ms.
 */
const ANNOUNCE_INTERVAL_MS = 100;
const ANNOUNCE_ATTEMPTS = 50;

/**
 * The sandbox tokens the inner frame may get. `allow-same-origin` is not in
 * the list: with it, the widget would run as `sandbox.waniwani.tools` and could
 * script this page.
 */
export const INNER_FRAME_SANDBOX_TOKENS = ["allow-scripts", "allow-forms"];

function proxyScript(): string {
	return `(function () {
	var inner = null;
	var loaded = false;
	var attempts = 0;
	var allowedTokens = ${JSON.stringify(INNER_FRAME_SANDBOX_TOKENS)};

	function sandboxFor(requested) {
		if (typeof requested !== "string") {
			return "allow-scripts";
		}
		var kept = [];
		var tokens = requested.split(/\\s+/);
		for (var i = 0; i < tokens.length; i++) {
			if (allowedTokens.indexOf(tokens[i]) !== -1 && kept.indexOf(tokens[i]) === -1) {
				kept.push(tokens[i]);
			}
		}
		return kept.join(" ");
	}

	function withCsp(html, csp) {
		if (typeof csp !== "string" || csp.length === 0) {
			return html;
		}
		var meta = '<meta http-equiv="Content-Security-Policy" content="' +
			csp.replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '">';
		var head = /<head(?:\\s[^>]*)?>/i.exec(html);
		if (head) {
			var at = head.index + head[0].length;
			return html.slice(0, at) + meta + html.slice(at);
		}
		var doctype = /^\\s*<!doctype[^>]*>/i.exec(html);
		if (doctype) {
			return doctype[0] + meta + html.slice(doctype[0].length);
		}
		return meta + html;
	}

	function announce() {
		if (loaded || attempts >= ${ANNOUNCE_ATTEMPTS}) {
			return;
		}
		attempts += 1;
		window.parent.postMessage({ jsonrpc: "2.0", method: "${PROXY_READY_METHOD}", params: {} }, "*");
		setTimeout(announce, ${ANNOUNCE_INTERVAL_MS});
	}

	window.addEventListener("message", function (event) {
		var data = event.data;
		if (event.source === window.parent) {
			if (data && data.method === "${RESOURCE_READY_METHOD}") {
				if (loaded) {
					return;
				}
				loaded = true;
				var params = data.params || {};
				inner = document.createElement("iframe");
				inner.setAttribute("sandbox", sandboxFor(params.sandbox));
				if (typeof params.allow === "string" && params.allow.length > 0) {
					inner.setAttribute("allow", params.allow);
				}
				inner.srcdoc = withCsp(typeof params.html === "string" ? params.html : "", params.csp);
				document.body.appendChild(inner);
				return;
			}
			if (inner && inner.contentWindow) {
				inner.contentWindow.postMessage(data, "*");
			}
			return;
		}
		if (inner && event.source === inner.contentWindow) {
			window.parent.postMessage(data, "*");
		}
	});

	announce();
})();`;
}

/** The inline script of the proxy page. */
export const PROXY_SCRIPT = proxyScript();

/** The inline style of the proxy page. */
export const PROXY_STYLE =
	"html,body{margin:0;padding:0;height:100%;overflow:hidden;background:transparent}iframe{display:block;width:100%;height:100%;border:0}";

/** The proxy page as HTML. */
export const PROXY_PAGE_HTML = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>MCP App sandbox</title><style>${PROXY_STYLE}</style></head><body><script>${PROXY_SCRIPT}</script></body></html>`;

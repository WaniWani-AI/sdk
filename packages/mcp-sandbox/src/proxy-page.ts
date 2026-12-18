/**
 * The sandbox proxy page and the widget frame page of `sandbox.waniwani.tools`.
 *
 * The chat (the host) points an iframe at the proxy page. The page announces
 * itself with `ui/notifications/sandbox-proxy-ready`, waits for
 * `ui/notifications/sandbox-resource-ready { html, sandbox, csp }` from its
 * parent,
 * then loads the frame page (`/frame`) in an inner frame sandboxed without
 * `allow-same-origin`. The frame page says it is ready, the proxy page sends
 * it the widget HTML, and the frame page writes that HTML into its own
 * document. The widget so runs at a real URL on this host (frameworks that
 * build URLs from `location.href` work) with an opaque origin. After that the
 * proxy page relays JSON-RPC both ways between the host and the widget. The
 * README of this package explains why there are two frames.
 *
 * `csp` is the widget's declared domains (`_meta.ui.csp` of its resource, in
 * the MCP Apps shape). The proxy page builds the widget's Content Security
 * Policy from them and puts it in the `<head>` of the widget HTML, before any
 * widget markup. The widget's requests and loaded resources reach only the
 * declared origins, and a widget that declares nothing reaches none. The proxy
 * page's own CSP lets its child frame hold only `/frame`, so the widget cannot
 * navigate its frame to another address, and a form post does not leave the
 * frame either, even to a declared origin: no data leaves.
 *
 * The host side of the handshake comes from the proxy page of the AI SDK
 * renderer work in this repo. The inner frame keeps only the sandbox tokens
 * in {@link INNER_FRAME_SANDBOX_TOKENS}, whatever the parent asks for.
 */

export const PROXY_READY_METHOD = "ui/notifications/sandbox-proxy-ready";
export const RESOURCE_READY_METHOD = "ui/notifications/sandbox-resource-ready";

/** Between the proxy page and the frame page only; never relayed to the host. */
export const FRAME_READY_METHOD = "waniwani/sandbox-frame-ready";
export const FRAME_WRITE_METHOD = "waniwani/sandbox-frame-write";

/** The path of the frame page that holds the widget. */
export const FRAME_PAGE_PATH = "/frame";

/** Domains kept per CSP directive; the rest of a longer list is dropped. */
export const MAX_DOMAINS_PER_DIRECTIVE = 64;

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
	var pendingHtml = null;
	var written = false;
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

	var SOURCE = /^((?:https?|wss?):\\/\\/(?:\\*\\.)?[a-z0-9-]+(?:\\.[a-z0-9-]+)*(?::\\d{1,5})?)(?:\\/[^\\s;,'"]*)?$/i;

	function domainsOf(csp, key) {
		var list = csp && typeof csp === "object" && Array.isArray(csp[key]) ? csp[key] : [];
		var kept = [];
		for (var i = 0; i < list.length && i < ${MAX_DOMAINS_PER_DIRECTIVE}; i++) {
			var match = typeof list[i] === "string" ? SOURCE.exec(list[i].trim()) : null;
			if (match) {
				var source = match[1].toLowerCase();
				if (kept.indexOf(source) === -1) {
					kept.push(source);
				}
			}
		}
		return kept;
	}

	function sources(domains, always) {
		var all = always.concat(domains);
		return all.length > 0 ? all.join(" ") : "'none'";
	}

	function policyFor(csp) {
		var connect = domainsOf(csp, "connectDomains");
		var resource = domainsOf(csp, "resourceDomains");
		var frame = domainsOf(csp, "frameDomains");
		var baseUri = domainsOf(csp, "baseUriDomains");
		var formTargets = [];
		for (var i = 0; i < connect.length; i++) {
			if (/^https?:/.test(connect[i])) {
				formTargets.push(connect[i]);
			}
		}
		var baseTargets = baseUri.slice();
		for (var j = 0; j < resource.length; j++) {
			if (baseTargets.indexOf(resource[j]) === -1) {
				baseTargets.push(resource[j]);
			}
		}
		return [
			"default-src 'none'",
			"script-src " + sources(resource, ["'unsafe-inline'", "'unsafe-eval'", "blob:", "data:"]),
			"style-src " + sources(resource, ["'unsafe-inline'", "blob:", "data:"]),
			"img-src " + sources(resource, ["blob:", "data:"]),
			"font-src " + sources(resource, ["blob:", "data:"]),
			"media-src " + sources(resource, ["blob:", "data:"]),
			"worker-src " + sources(resource, ["blob:"]),
			"connect-src " + sources(connect, []),
			"form-action " + sources(formTargets, []),
			"frame-src " + sources(frame, []),
			"base-uri " + sources(baseTargets, []),
			"object-src 'none'"
		].join("; ");
	}

	function withCsp(html, csp) {
		var meta = '<meta http-equiv="Content-Security-Policy" content="' +
			policyFor(csp).replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '">';
		var body = html.charCodeAt(0) === 0xfeff ? html.slice(1) : html;
		var doctype = /^[\\t\\n\\f\\r ]*<!doctype[^>]*>/i.exec(body);
		if (doctype) {
			return doctype[0] + meta + body.slice(doctype[0].length);
		}
		return "<!DOCTYPE html>" + meta + body;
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
				pendingHtml = withCsp(typeof params.html === "string" ? params.html : "", params.csp);
				inner = document.createElement("iframe");
				inner.setAttribute("sandbox", sandboxFor(params.sandbox));
				inner.setAttribute("referrerpolicy", "no-referrer");
				if (typeof params.allow === "string" && params.allow.length > 0) {
					inner.setAttribute("allow", params.allow);
				}
				inner.src = "${FRAME_PAGE_PATH}";
				document.body.appendChild(inner);
				return;
			}
			if (written && inner && inner.contentWindow) {
				inner.contentWindow.postMessage(data, "*");
			}
			return;
		}
		if (!inner || event.source !== inner.contentWindow) {
			return;
		}
		if (!written) {
			if (data && data.method === "${FRAME_READY_METHOD}") {
				written = true;
				inner.contentWindow.postMessage(
					{ jsonrpc: "2.0", method: "${FRAME_WRITE_METHOD}", params: { html: pendingHtml } },
					"*"
				);
				pendingHtml = null;
			}
			return;
		}
		if (data && (data.method === "${FRAME_READY_METHOD}" || data.method === "${FRAME_WRITE_METHOD}")) {
			return;
		}
		window.parent.postMessage(data, "*");
	});

	announce();
})();`;
}

/** The inline script of the proxy page. */
export const PROXY_SCRIPT = proxyScript();

/** The inline style of the proxy page. */
export const PROXY_STYLE =
	":root{color-scheme:light dark}html,body{margin:0;padding:0;height:100%;overflow:hidden;background:transparent}iframe{display:block;width:100%;height:100%;border:0}";

/**
 * Both pages declare `light dark`, as most widgets do, so the browser paints
 * no opaque canvas behind a transparent widget in a dark host.
 */
const COLOR_SCHEME_META = '<meta name="color-scheme" content="light dark">';

/** The proxy page as HTML. */
export const PROXY_PAGE_HTML = `<!DOCTYPE html><html><head><meta charset="utf-8">${COLOR_SCHEME_META}<title>MCP App sandbox</title><style>${PROXY_STYLE}</style></head><body><script>${PROXY_SCRIPT}</script></body></html>`;

/**
 * The script of the frame page. It accepts one write, only from its parent on
 * this host, and only while its own origin is opaque (the page is sandboxed
 * without `allow-same-origin`, by the proxy page and by its CSP header).
 * `document.open` keeps the document URL, so the widget sees `/frame` on this
 * host as its location.
 *
 * A document with an opaque origin throws a `SecurityError` on
 * `document.cookie`, `localStorage` and `sessionStorage`, and framework
 * widgets (a Next.js widget sets a cookie as it starts) stop there. Before it
 * writes the widget, the page gives the document an in-memory cookie jar and
 * in-memory storage. They live as long as the frame and leave it never.
 * `document.open` keeps the window and the document, so the widget sees them.
 */
function frameScript(): string {
	return `(function () {
	if (window.parent === window || self.origin !== "null") {
		return;
	}
	var hostOrigin = new URL(location.href).origin;
	var done = false;

	function memoryStorage() {
		var items = Object.create(null);
		var keys = [];
		return {
			get length() {
				return keys.length;
			},
			key: function (index) {
				return index >= 0 && index < keys.length ? keys[index] : null;
			},
			getItem: function (name) {
				name = String(name);
				return keys.indexOf(name) === -1 ? null : items[name];
			},
			setItem: function (name, value) {
				name = String(name);
				if (keys.indexOf(name) === -1) {
					keys.push(name);
				}
				items[name] = String(value);
			},
			removeItem: function (name) {
				name = String(name);
				var at = keys.indexOf(name);
				if (at !== -1) {
					keys.splice(at, 1);
					delete items[name];
				}
			},
			clear: function () {
				keys = [];
				items = Object.create(null);
			}
		};
	}

	function memoryCookies() {
		var jar = memoryStorage();
		return {
			get: function () {
				var pairs = [];
				for (var i = 0; i < jar.length; i++) {
					var name = jar.key(i);
					pairs.push(name + "=" + jar.getItem(name));
				}
				return pairs.join("; ");
			},
			set: function (value) {
				var parts = String(value).split(";");
				var pair = parts[0];
				var at = pair.indexOf("=");
				if (at === -1) {
					return;
				}
				var name = pair.slice(0, at).trim();
				if (name.length === 0) {
					return;
				}
				var maxAge = null;
				var expires = null;
				for (var i = 1; i < parts.length; i++) {
					var attribute = parts[i].trim();
					var lower = attribute.toLowerCase();
					if (lower.indexOf("max-age=") === 0) {
						var seconds = attribute.slice(8).trim();
						if (/^-?\\d+$/.test(seconds)) {
							maxAge = Number(seconds);
						}
					} else if (lower.indexOf("expires=") === 0) {
						var time = Date.parse(attribute.slice(8));
						if (!isNaN(time)) {
							expires = time;
						}
					}
				}
				var expired = maxAge !== null ? maxAge <= 0 : expires !== null && expires <= Date.now();
				if (expired) {
					jar.removeItem(name);
					return;
				}
				jar.setItem(name, pair.slice(at + 1).trim());
			}
		};
	}

	function giveMemoryState() {
		var cookies = memoryCookies();
		try {
			Object.defineProperty(document, "cookie", { configurable: true, get: cookies.get, set: cookies.set });
			Object.defineProperty(window, "localStorage", { configurable: true, value: memoryStorage() });
			Object.defineProperty(window, "sessionStorage", { configurable: true, value: memoryStorage() });
		} catch (error) {
			return;
		}
	}

	window.addEventListener("message", function (event) {
		if (done || event.source !== window.parent || event.origin !== hostOrigin) {
			return;
		}
		var data = event.data;
		if (!data || data.method !== "${FRAME_WRITE_METHOD}" || !data.params || typeof data.params.html !== "string") {
			return;
		}
		done = true;
		giveMemoryState();
		document.open();
		document.write(data.params.html);
		document.close();
	});
	window.parent.postMessage({ jsonrpc: "2.0", method: "${FRAME_READY_METHOD}", params: {} }, hostOrigin);
})();`;
}

/** The inline script of the frame page. */
export const FRAME_SCRIPT = frameScript();

/** The frame page as HTML, before the widget HTML replaces it. */
export const FRAME_PAGE_HTML = `<!DOCTYPE html><html><head><meta charset="utf-8">${COLOR_SCHEME_META}<title>MCP App</title></head><body><script>${FRAME_SCRIPT}</script></body></html>`;

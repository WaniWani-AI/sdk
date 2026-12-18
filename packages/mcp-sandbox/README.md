# mcp-sandbox

The sandbox host for MCP App widgets: `sandbox.waniwani.tools`. It serves two pages, the proxy page and the frame page inside it, that the Waniwani dashboard uses to show the widgets of a past conversation. The package is private and never published to npm. It deploys as its own Vercel project, with its function in `fra1` (Frankfurt), and one host serves both the US and the EU dashboards.

| Path | Answer |
|---|---|
| `/proxy` | The proxy page. `Cache-Control: no-store`, a CSP with `frame-ancestors` and `frame-src` (this host's `/frame` only), no cookie. |
| `/frame` | The frame page that becomes the widget's document. `Cache-Control: no-store`, a CSP with `frame-ancestors` and `sandbox allow-scripts allow-forms`, no cookie. |
| `/` | A plain page that says who operates the host and how to report a problem. |
| `/.well-known/security.txt` | RFC 9116 contact file (`security@waniwani.ai`). |
| any other path | 404 |

Every answer carries `Referrer-Policy: no-referrer` and `X-Content-Type-Options: nosniff`. Only `GET` and `HEAD` are accepted.

## Why a widget sits in two frames

A widget is HTML written by the team that built the MCP server. In the dashboard it would run next to the viewer's login. Two frames keep it away from that login.

```
dashboard page (app.waniwani.ai or eu.app.waniwani.ai)
└── outer frame: https://sandbox.waniwani.tools/proxy
    sandbox="allow-scripts allow-same-origin allow-forms"
    └── inner frame: https://sandbox.waniwani.tools/frame, then the widget HTML
        sandbox="allow-scripts allow-forms"   (no allow-same-origin)
```

1. **The outer frame is the proxy page, on a host of its own.** It is a different site from the dashboard, so it never sees the dashboard's cookies, storage or DOM. It needs `allow-same-origin` only to run as `sandbox.waniwani.tools`; the MCP Apps spec asks for exactly this: the host and the frame must have different origins.
2. **The inner frame holds the widget and has an opaque origin.** It loads `/frame` from this host, and that page writes the widget HTML into its own document, so the widget runs at a real URL (`https://sandbox.waniwani.tools/frame`). Frameworks that build URLs from `location.href`, such as the Next.js bootstrap of a widget, need that; a `srcdoc` document has `about:srcdoc` as its location and they crash there. The frame has no `allow-same-origin`, and its CSP header carries `sandbox allow-scripts allow-forms` as well, so the browser gives it a unique origin that matches nothing: no cookie of any site, no `localStorage`, no access to the proxy page or the dashboard. A credentialed `fetch` from the widget to the dashboard is a cross-site request and gets no session. Because a document with an opaque origin throws on `document.cookie`, `localStorage` and `sessionStorage`, and framework widgets (Next.js among them) use them as they start, the frame page gives the widget an in-memory cookie jar and in-memory storage before it writes the HTML. They live as long as the frame and are never sent anywhere. The proxy page keeps only `allow-scripts` and `allow-forms` for this frame, whatever its parent asks for (`INNER_FRAME_SANDBOX_TOKENS` in `src/proxy-page.ts`).
3. **The dashboard sends no widget HTML and no conversation data to this host.** The dashboard fetches the HTML and the widget's declared domains from its own regional API (`GET /api/mcp/chat/resource?uri=…&environmentId=…`, same-origin, with the viewer's session, JSON answer `{ uri, html, csp }`), then hands them to the proxy page in the browser with `postMessage`, sent only to the `sandbox.waniwani.tools` origin. The requests to `/proxy` and `/frame` carry no query string and no referrer, so this host's request log shows two bare paths per widget and nothing about the conversation. Neither page stores anything.

## The handshake

Between the dashboard and the proxy page, two messages, in either order relative to the dashboard's fetch:

1. The proxy page posts `ui/notifications/sandbox-proxy-ready` to its parent on load, then every 100 ms (at most 50 times) until it gets an answer. The dashboard can start listening after the page has loaded, so one announcement could be missed.
2. The dashboard waits until it has both the fetched HTML and one ready announcement, then posts `ui/notifications/sandbox-resource-ready` with `{ html, sandbox: "allow-scripts allow-forms", csp }`, where `csp` is the widget's declared domains. The proxy page builds the widget's CSP, creates the inner frame on `/frame`, once; a second answer is ignored.

Between the proxy page and the frame page, two more, which never leave this host's two frames:

3. The frame page posts `waniwani/sandbox-frame-ready` to its parent, addressed to this host's origin. It does nothing if its own origin is not opaque.
4. The proxy page answers with `waniwani/sandbox-frame-write { html }`, once; `html` holds the widget's CSP meta tag right after its doctype. The frame page accepts it only from its parent and only from this host's origin, sets up the in-memory cookie jar and storage, then writes the HTML with `document.open`, `document.write` and `document.close`. The document keeps the `/frame` URL. The proxy page never relays these two methods to the dashboard, even later.

After that the proxy page relays every message: from its parent to the widget, and from the widget to its parent. The widget speaks the usual MCP Apps protocol (`ui/initialize`, `ui/notifications/tool-input`, `ui/notifications/tool-result`, `ui/notifications/size-changed`, `ui/open-link`…) as if the dashboard were its direct parent. The dashboard accepts messages only from this frame and this origin.

In a past conversation the dashboard chat is read-only. It answers a widget's `tools/call` and `ui/message` requests with a JSON-RPC error, so a replayed widget cannot call a tool of the MCP server or post a message in the chat. Links the widget opens still open.

The widget's network requests and loaded resources are limited by its CSP (next section): they reach only the origins its developer declared for it. A form post does not leave the widget frame, even to a declared origin: the browser refuses it, the user sees an error page in the frame (or the widget stays as it was), and no data leaves. The proxy page's CSP lets its child frame hold only `/frame`, so the widget cannot navigate its frame to another address and carry data out in the URL. A widget that calls its own API from a declared domain still does so in a replay, as in the live conversation. The widget never gets the dashboard's cookies or session, because its origin is opaque.

## The CSPs

The proxy page's CSP header holds `frame-ancestors` (only the dashboards may frame the page), `object-src 'none'` and `frame-src https://sandbox.waniwani.tools/frame` (this host's origin and the exact `/frame` path). With that `frame-src`, a navigation of the widget's frame to any other address is refused, and so is a form post, even to a declared origin, because it would navigate the frame: no request leaves, and the frame shows the browser's error page (Chrome) or keeps the widget (Safari).

The frame page's CSP header stays on the widget's document, since the widget HTML replaces the page in the same document. It holds what is the same for every widget: `frame-ancestors` (this host and the dashboards), `object-src 'none'`, and `sandbox allow-scripts allow-forms`.

Each widget also gets a CSP of its own, built from the domains it declares in its resource's `_meta.ui.csp` (MCP Apps). The proxy page writes it as a `<meta http-equiv="Content-Security-Policy">` tag right after the doctype, before any of the widget's markup, so it lands in `<head>` and applies to every script the widget runs. It first removes one leading byte-order mark. Only ASCII whitespace (tab, line feed, form feed, carriage return, space) may come before the doctype: when the HTML does not start that way, the proxy page writes `<!DOCTYPE html>` and the meta tag before it. Any other leading character, such as a non-breaking space, would make the parser open `<body>` first, and browsers ignore a CSP meta tag there.

| Directive | Allowed |
|---|---|
| `default-src` | `'none'` |
| `script-src` | `'unsafe-inline' 'unsafe-eval' blob: data:` and `resourceDomains` |
| `style-src` | `'unsafe-inline' blob: data:` and `resourceDomains` |
| `img-src`, `font-src`, `media-src` | `blob: data:` and `resourceDomains` |
| `worker-src` | `blob:` and `resourceDomains` |
| `connect-src` | `connectDomains` |
| `form-action` | the `http`/`https` entries of `connectDomains`; a post to them still does not leave the widget frame, because the proxy page's `frame-src` refuses the navigation |
| `frame-src` | `frameDomains` |
| `base-uri` | `baseUriDomains` and `resourceDomains` |
| `object-src` | `'none'` |

`base-uri` also takes `resourceDomains` because a widget built with Next.js ships `<base href="https://<its deployment>/">` and often declares only its resource and connect domains. A base URL only changes how relative URLs resolve: each request still meets its own directive, so this opens no new origin.

An empty list gives `'none'`. A widget that declares nothing so reaches no outside origin: it can still run its inline code and show its own markup. The proxy page keeps an entry only if it is an `http`, `https`, `ws` or `wss` URL with a plain host (a `*.` subdomain wildcard is allowed) and an optional port; a path is cut to the origin. Any other entry (a keyword, a bare `*`, a quote, a `;`) is dropped. Only the first 64 entries of each list are read. Policies only add up, so markup in the widget cannot loosen this one.

Both pages declare `color-scheme: light dark`, so the browser paints no opaque canvas behind a transparent widget in a dark dashboard.

`frame-ancestors` comes from the `MCP_SANDBOX_FRAME_ANCESTORS` variable: space-separated origins. When it is not set, it is `https://app.waniwani.ai https://eu.app.waniwani.ai`. A value that is not a bare `http`/`https` origin stops the function at start, so a typo never opens the page to every site. Add a staging or preview dashboard origin there when it needs widgets.

## Run it locally

```bash
cd packages/mcp-sandbox
MCP_SANDBOX_FRAME_ANCESTORS=http://localhost:3000 bun run dev   # http://localhost:3999
```

Point the dashboard at `http://127.0.0.1:3999/proxy` (`NEXT_PUBLIC_MCP_SANDBOX_URL` in the app). `127.0.0.1` and `localhost` are different sites, as in production.

## Deploy

One Vercel project, `mcp-sandbox`, on the `waniwani` team:

- Root directory `packages/mcp-sandbox`, no framework, no build step. `vercel.json` pins the function to `fra1` and sends every path to `api/index.ts` with one entry in `routes`. Vercel reads `routes` before its static files, so no path reaches a static file, even though a git deploy publishes the package folder as one. `rewrites` would not work here: Vercel reads them after the static files.
- Domain `sandbox.waniwani.tools` (the `*.waniwani.tools` wildcard already points at Vercel).
- `MCP_SANDBOX_FRAME_ANCESTORS` only if the default origins are not right.

Check after a deploy: `curl -sI https://sandbox.waniwani.tools/proxy` and `…/frame` show `x-vercel-id` with `fra1`, `cache-control: no-store` and their CSP; `/` and `/.well-known/security.txt` answer 200; any other path answers 404.

The relative imports in `api/` and `src/` end in `.js`: the package is `"type": "module"`, and Node's ESM loader needs the extension once Vercel has compiled the files to JavaScript.

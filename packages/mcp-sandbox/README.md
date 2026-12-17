# mcp-sandbox

The sandbox host for MCP App widgets: `sandbox.waniwani.tools`. It serves one page, the proxy page, that the Waniwani dashboard uses to show the widgets of a past conversation. The package is private and never published to npm. It deploys as its own Vercel project, with its function in `fra1` (Frankfurt), and one host serves both the US and the EU dashboards.

| Path | Answer |
|---|---|
| `/proxy` | The proxy page. `Cache-Control: no-store`, a CSP with `frame-ancestors`, no cookie. |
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
    └── inner frame: srcdoc = the widget HTML
        sandbox="allow-scripts allow-forms"   (no allow-same-origin)
```

1. **The outer frame is the proxy page, on a host of its own.** It is a different site from the dashboard, so it never sees the dashboard's cookies, storage or DOM. It needs `allow-same-origin` only to run as `sandbox.waniwani.tools`; the MCP Apps spec asks for exactly this: the host and the frame must have different origins.
2. **The inner frame holds the widget and has an opaque origin.** It has no `allow-same-origin`, so the browser gives it a unique origin that matches nothing: no cookie of any site, no `localStorage`, no access to the proxy page or the dashboard. A credentialed `fetch` from the widget to the dashboard is a cross-site request and gets no session. The proxy page keeps only `allow-scripts` and `allow-forms` for this frame, whatever its parent asks for (`INNER_FRAME_SANDBOX_TOKENS` in `src/proxy-page.ts`).
3. **The widget HTML never reaches this host.** The dashboard fetches the HTML from its own regional API (`GET /api/mcp/chat/resource?uri=…&environmentId=…`, same-origin, with the viewer's session, JSON answer), then hands it to the proxy page in the browser with `postMessage`, sent only to the `sandbox.waniwani.tools` origin. The request to `/proxy` carries no query string and no referrer, so this host's request log shows one path and nothing about the conversation. The proxy page stores nothing.

## The handshake

Two messages, in either order relative to the dashboard's fetch:

1. The proxy page posts `ui/notifications/sandbox-proxy-ready` to its parent on load, then every 100 ms (at most 50 times) until it gets an answer. The dashboard can start listening after the page has loaded, so one announcement could be missed.
2. The dashboard waits until it has both the fetched HTML and one ready announcement, then posts `ui/notifications/sandbox-resource-ready` with `{ html, sandbox: "allow-scripts allow-forms" }`. The proxy page creates the inner frame with that HTML as `srcdoc`, once; a second answer is ignored.

After that the proxy page relays every message: from its parent to the widget, and from the widget to its parent. The widget speaks the usual MCP Apps protocol (`ui/initialize`, `ui/notifications/tool-input`, `ui/notifications/tool-result`, `ui/notifications/size-changed`, `ui/open-link`…) as if the dashboard were its direct parent. The dashboard accepts messages only from this frame and this origin.

In a past conversation the dashboard chat is read-only: it answers `tools/call` and `ui/message` from a widget with a JSON-RPC error, so a replayed widget cannot book, submit or send anything. Links the widget opens still open.

## The CSP of the proxy page

The inner frame is a `srcdoc` document, and a `srcdoc` document inherits the CSP of its parent. So the proxy page's CSP holds only what no widget needs: `frame-ancestors` (only the dashboards may frame the page) and `object-src 'none'`. It sets no `script-src`, `connect-src` or `img-src`, since those would also apply to the widget. A per-widget CSP built from the resource's metadata is not in this version.

`frame-ancestors` comes from the `MCP_SANDBOX_FRAME_ANCESTORS` variable: space-separated origins. When it is not set, it is `https://app.waniwani.ai https://eu.app.waniwani.ai`. A value that is not a bare `http`/`https` origin stops the function at start, so a typo never opens the page to every site. Add a staging or preview dashboard origin there when it needs widgets.

## Run it locally

```bash
cd packages/mcp-sandbox
MCP_SANDBOX_FRAME_ANCESTORS=http://localhost:3000 bun run dev   # http://localhost:3999
```

Point the dashboard at `http://127.0.0.1:3999/proxy` (`NEXT_PUBLIC_MCP_SANDBOX_URL` in the app). `127.0.0.1` and `localhost` are different sites, as in production.

## Deploy

One Vercel project, `mcp-sandbox`, on the `waniwani` team:

- Root directory `packages/mcp-sandbox`, no framework. The build only creates an empty `public` folder, so Vercel serves no static file and every path reaches the function. `vercel.json` pins the function to `fra1` and sends every path to `api/index.ts`.
- Domain `sandbox.waniwani.tools` (the `*.waniwani.tools` wildcard already points at Vercel).
- `MCP_SANDBOX_FRAME_ANCESTORS` only if the default origins are not right.

Check after a deploy: `curl -sI https://sandbox.waniwani.tools/proxy` shows `x-vercel-id` with `fra1`, `cache-control: no-store` and the CSP; `/` and `/.well-known/security.txt` answer 200; any other path answers 404.

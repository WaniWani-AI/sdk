---
"@waniwani/chat": minor
---

MCP App widgets can render behind a sandbox proxy page on an origin of their own. Set `mcp.sandboxUrl` on `ChatEmbed` to the URL of that page: each widget frame then loads the proxy page, the chat fetches the resource from `mcp.resourceEndpoint` as JSON (`{ uri, html }`) with the page's cookies, and the proxy page renders the HTML in an inner frame sandboxed with `allow-scripts allow-forms` (an opaque origin). Without `sandboxUrl`, nothing changes.

In a `readOnly` chat, a widget's `tools/call` and `ui/message` requests now get a JSON-RPC error instead of running. Links still open.

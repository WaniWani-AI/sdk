---
"@waniwani/chat": patch
---

A link that a widget opens (a button in an MCP App widget, through `ui/open-link`) now emits `link.clicked` to `onEvent`, with the address that opens, as a link in an assistant message does. Before, only links in the message text emitted it.

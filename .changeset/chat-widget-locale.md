---
"@waniwani/chat": patch
---

The chat sends the user's language to the widgets it shows, in the MCP Apps host context (`hostContext.locale`). It is the `locale` the page sets on the chat, or the browser's language. Before, the chat sent none, so `useUser().locale` was `en-US` for every visitor. A widget that formats or translates with it now follows the visitor's language.

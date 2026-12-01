---
"@waniwani/kit": patch
---

`/mcp` answers CORS preflights and returns `Access-Control-Allow-Origin`, so a host that connects from a browser can reach the server. Widget HTML starts with `<!doctype html>`, so every host renders it in standards mode.

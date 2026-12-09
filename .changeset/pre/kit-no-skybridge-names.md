---
"@waniwani/kit": major
---

Kit 2 drops every name that came from Skybridge. Widgets read the server URL with `getServerUrl()` (new, usable outside components) or `useServerUrl()` from `@waniwani/kit/web`, and the widget page sets `window.waniwani` instead of `window.skybridge`. The `skybridge/web` import alias is gone: import from `@waniwani/kit/web`, including `useWaniwani` in place of the SDK's `@waniwani/sdk/mcp/react/skybridge` adapter. The widget's handshake name is `waniwani-kit`, and widget state outside ChatGPT is saved under `ww:`; state saved by 1.x still reads back. The `migrate-waniwani-kit-1-to-2` skill has a replacement for each name: `npx skills add WaniWani-AI/sdk -s migrate-waniwani-kit-1-to-2`.

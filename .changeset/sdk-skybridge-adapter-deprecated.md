---
"@waniwani/sdk": patch
---

`useWaniwani` from `@waniwani/sdk/mcp/react/skybridge` is deprecated. It does not build in a kit 2 app: in a kit app, import `useWaniwani` from `@waniwani/kit/web`, with the same options and the same return value. In an app that runs Skybridge itself, the adapter keeps working, and the next major version removes it.

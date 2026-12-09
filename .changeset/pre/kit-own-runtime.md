---
"@waniwani/kit": major
---

The kit now builds and serves your app with its own runtime. The MCP server, widget bundling, the dev server and the Vercel and Docker output all come from `@waniwani/kit`, with fewer third-party dependencies. Tools, widgets, flows and endpoints need no change, and every tool, resource and widget answers hosts exactly as before.

- The project files ship inside the package; no template is downloaded at build time. `--template` and `WANIWANI_TEMPLATE` are refused.
- `waniwani init --host` takes `vercel`, `container` (Docker) or `none`, and refuses any other value.
- An ejected project is a plain Vite and MCP SDK project. Eject again to pick up 2.0.
- Widget code that used a Skybridge name (`window.skybridge`, `skybridge/web`, the SDK's Skybridge adapter) moves to `@waniwani/kit/web`, with a replacement for each name in the migration skill.
- Claude's widget domain is derived from the server's own URL. A server behind a proxy that forwarded its public URL in a header gets a new widget domain in Claude.

Migrate with `npx skills add WaniWani-AI/sdk -s migrate-waniwani-kit-1-to-2`.

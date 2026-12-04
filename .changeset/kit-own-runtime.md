---
"@waniwani/kit": major
---

The kit now builds and serves your app with its own runtime. The MCP server, widget bundling, the dev server and the Vercel and Docker output all come from `@waniwani/kit`, with fewer third-party dependencies. Tools, widgets, flows and endpoints need no change, and every tool, resource and widget answers hosts exactly as before.

- The project files ship inside the package; no template is downloaded at build time. `--template` and `WANIWANI_TEMPLATE` are refused.
- `waniwani init --host` takes `vercel`, `container` (Docker) or `none`, and refuses any other value.
- An ejected project is a plain Vite and MCP SDK project. Eject again to pick up 2.0.
- Widget code that imports from `skybridge/web` keeps working for the names the kit's runtime serves; the migration lists the ones it does not, and what replaces them.

Migrate with `npx skills add WaniWani-AI/sdk -s migrate-waniwani-kit-1-to-2`.

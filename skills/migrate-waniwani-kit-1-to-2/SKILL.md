---
name: migrate-waniwani-kit-1-to-2
description: "Migrate an app from @waniwani/kit 1.x to 2.x. 2.0 builds and serves the app with the kit's own runtime: tools, widgets, flows and endpoints need no change. Bump the dependency, drop any widget-framework packages the app declared for the kit, move test harnesses and scripts that reached into the old runtime, and eject again if the repo was ejected. Trigger when the user is on @waniwani/kit 1.x and wants 2.0, or after bumping sees `--host`, `--template` or `WANIWANI_TEMPLATE` refused, a widget build fail on a `skybridge/web` import, a test fail on `skybridge/server`, or an ejected repo's build script fail."
metadata:
  author: Waniwani
---

# Migrate `@waniwani/kit` 1 → 2

A self-contained migration for the hop to `2.x`.

**Precondition:** the app is on `@waniwani/kit@1.x`. On 0.x, bump to 1.x first and run `waniwani check`.

## What 2.0 changes

The kit builds, bundles and serves the app itself. The generated project in `.waniwani/` comes from files inside the package, and no template is downloaded. Every tool, widget resource and tool result is the same as on 1.x, so a host sees no change and a deployed widget renders the same.

Nothing under `tools/`, `widgets/`, `flows/`, `api/` or `well-known/` changes. Every export of `@waniwani/kit/web` keeps its name and behavior, and `window.skybridge.serverUrl` is still set in every widget.

| On 1.x | On 2.x |
| --- | --- |
| `waniwani init --host <any value>` | Only `vercel`, `container` or `none`; any other value is refused before a file is written |
| `--template <source>` or `WANIWANI_TEMPLATE` to pick the project files | Refused: the project files ship inside `@waniwani/kit`. Remove the flag and unset the variable |
| `.waniwani/` carried a hosting platform's config file and a deploy script for it | Deploy with the app's `vercel.json` (Vercel) or the generated `Dockerfile` (container) |
| The dev server served a widget at `/_skybridge/view/<name>` | `/_waniwani/view/<name>`. Update scripts that load it (screenshot or render scripts) |
| A test built `new McpServer()` from `skybridge/server` and passed it to `registerApp` | Build `new AppServer(info, options)` from `@waniwani/kit/server` (see step 4) |
| Claude's widget domain read a proxy's forwarded-URL header | It is derived from the server's own URL; servers that sit behind such a proxy and are connected in Claude get a new widget domain |
| An ejected repo built with the 1.x eject | Eject again from the app folder: the new tree has its own `dev`, `build` and `start` scripts |

`dev` and `start` serve on the platform link's port, then `PORT` (from the shell or the app's `.env`), then the first free port from 3000, as on 1.x.

## Steps

1. Set `"@waniwani/kit": "^2.0.0"` in `package.json`.
2. The kit brings everything the build needs. If `package.json` declares `skybridge` or `@skybridge/devtools` (only an app that imported from them directly does), remove both, and in widget code replace:
   - `import { useToolInfo } from "skybridge/web"` and `useToolInfo().responseMetadata` with `import { useToolResponseMetadata } from "@waniwani/kit/web"` and `useToolResponseMetadata()`.
   - `import { useWaniwani } from "@waniwani/sdk/mcp/react/skybridge"` with `import { useWaniwani } from "@waniwani/kit/web"`. Same options, same return value.
   - `window.skybridge.serverUrl` with `useServerUrl()` from `@waniwani/kit/web` (optional: the global stays).

   These old imports still work on 2.x, so this step can wait. They go away in a later major version.
3. A widget that imports one of these names from `skybridge/web` fails its build on 2.x, because the kit's runtime does not serve them: `AppsSdkBridge`, `McpAppBridge`, `SetGlobalsEvent`, `createStore`, `generateHelpers`, `getAdaptor`, `useAppsSdkContext`, `useHostContext`, `useHostInfo`, `useMcpAppContext`, `useRegisterViewTool`. Search for them:

   ```bash
   grep -rnE "from ['\"]skybridge/web['\"]" widgets lib
   ```

   Replace host checks (`useHostInfo`, `useHostContext`) with `useLayout()` and `useUser()` from `@waniwani/kit/web`, widget state stores (`createStore`) with `useWidgetState()`, and remove the rest.
4. Test harnesses: a test that does `registerApp(new McpServer(...))` with `McpServer` from `skybridge/server` builds the server from the kit instead:

   ```ts
   import { AppServer } from "@waniwani/kit/server";

   const server = new AppServer({ name: "my-app", version: "1.0.0" }, { capabilities: {} });
   await registerApp(server);
   ```

   Its MCP SDK server is `server.mcp` and its Express app is `server.express`.
5. Delete `.waniwani/` so the next build starts from the new project files.
6. If the repo was ejected, run `npx @waniwani/kit@2 eject --out <dir>` from the original app folder and replace the ejected tree with the result.
7. Install, then check, build and test:

```bash
bun install
bunx waniwani check && bunx waniwani build
bun run typecheck && bun test
```

A build that passes and a `waniwani dev` session whose widgets render as before mean the migration is done.

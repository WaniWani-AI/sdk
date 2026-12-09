---
name: migrate-waniwani-kit-1-to-2
description: "Migrate an app from @waniwani/kit 1.x to 2.x. 2.0 builds and serves the app with the kit's own runtime and drops every Skybridge name: bump the dependency, rename `window.skybridge` to `getServerUrl()` / `window.waniwani`, move imports from `skybridge/web` and `@waniwani/sdk/mcp/react/skybridge` to `@waniwani/kit/web`, drop widget-framework packages, move test harnesses and scripts that reached into the old runtime, and eject again if the repo was ejected. Trigger when the user is on @waniwani/kit 1.x and wants 2.0, or after bumping sees `--host`, `--template` or `WANIWANI_TEMPLATE` refused, a widget build fail on `skybridge/web`, a typecheck fail on `window.skybridge`, a test fail on `skybridge/server`, or an ejected repo's build script fail."
metadata:
  author: Waniwani
---

# Migrate `@waniwani/kit` 1 → 2

A self-contained migration for the hop to `2.x`.

**Precondition:** the app is on `@waniwani/kit@1.x`. On 0.x, bump to 1.x first and run `waniwani check`.

## What 2.0 changes

The kit builds, bundles and serves the app itself. The generated project in `.waniwani/` comes from files inside the package, and no template is downloaded. Every tool, widget resource and tool result is the same as on 1.x, so a host sees no change and a deployed widget renders the same.

Every export of `@waniwani/kit/web` keeps its name and behavior. Code that only imports from `@waniwani/kit`, `@waniwani/kit/web` and `@waniwani/sdk` needs no change.

2.0 removes every name that came from Skybridge. Code that used one of them changes; step 2 has the exact replacement for each:

| On 1.x | On 2.x |
| --- | --- |
| `window.skybridge.serverUrl` (or `window.skybridge?.serverUrl`) | `getServerUrl()` from `@waniwani/kit/web`, anywhere; or `useServerUrl()` in a component. Both return `""` when there is no widget page |
| `window.skybridge.hostType` | `window.waniwani?.hostType` |
| A script or test that sets `window.skybridge = { hostType, serverUrl }` to stand in for the widget page | Sets `window.waniwani = { hostType, serverUrl }` |
| `import { useWaniwani } from "@waniwani/sdk/mcp/react/skybridge"` | `import { useWaniwani } from "@waniwani/kit/web"`: same options, same return value. The SDK adapter does not build in a kit 2 app |
| `import … from "skybridge/web"` | `@waniwani/kit/web`, with the renames in step 3 |
| A `declare global { interface Window { skybridge: … } }` in the app | Delete it: the kit declares `window.waniwani` |
| The widget gives the host the name `skybridge-app` in its handshake | `waniwani-kit` |
| Widget state outside ChatGPT is kept in `localStorage` under `sb:` | Under `ww:`. State saved under `sb:` still reads back and moves to `ww:` the next time the widget saves it |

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
2. Find every Skybridge name in the app (code, tests and scripts; not `node_modules`, `.waniwani` or `dist`):

   ```bash
   grep -rnE "skybridge" --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.json' \
     --exclude-dir=node_modules --exclude-dir=.waniwani --exclude-dir=dist --exclude-dir=.agents --exclude-dir=.claude \
     --exclude=package-lock.json --exclude=skills-lock.json .
   ```

   Lockfiles are left out because the install in step 7 rewrites them, and `.agents/` and `.claude/` because they hold other tools' skills, not app code.

   Then apply each replacement. They are mechanical:

   - **Server URL.** Replace `window.skybridge?.serverUrl` and `window.skybridge.serverUrl` with `getServerUrl()`, and add `getServerUrl` to the file's import from `@waniwani/kit/web` (add `import { getServerUrl } from "@waniwani/kit/web";` if there is none). It works in components and in plain functions alike, and at module level too: the page sets the URL before the bundle runs.

     ```bash
     grep -rlE "window\.skybridge\??\.serverUrl" --include='*.ts' --include='*.tsx' --exclude-dir=node_modules --exclude-dir=.waniwani --exclude-dir=.agents --exclude-dir=.claude . \
       | xargs sed -i.bak -E 's/window\.skybridge\??\.serverUrl/getServerUrl()/g'
     ```

     Other reads of the same global get the same replacement, for example `(globalThis as { skybridge?: { serverUrl?: string } }).skybridge?.serverUrl` or `(window as any).skybridge.serverUrl`: replace the whole expression with `getServerUrl()`. Search for them with `grep -rn "\.skybridge\b" --include='*.ts' --include='*.tsx' --exclude-dir=node_modules .`.

     `getServerUrl()` returns `""`, never `undefined`. An expression such as `getServerUrl() ?? ""` still works; a check written as `=== undefined` becomes `=== ""`, and `typeof window === "undefined" ? undefined : getServerUrl()` becomes `getServerUrl()`.
   - **Host type.** Replace `window.skybridge?.hostType` and `window.skybridge.hostType` with `window.waniwani?.hostType`.
   - **Scripts and tests that stand in for the widget page** (screenshot scripts, render scripts, e2e harnesses) set the global themselves. Rename it: `window.skybridge = {` becomes `window.waniwani = {`, with the same `hostType` and `serverUrl` fields.

     ```bash
     grep -rl "window.skybridge = " --exclude-dir=node_modules --exclude-dir=.waniwani --exclude-dir=.agents --exclude-dir=.claude . \
       | xargs sed -i.bak 's/window\.skybridge = /window.waniwani = /g'
     ```
   - **Test doubles.** A unit test that fakes the page with `globalThis.window = { skybridge: { serverUrl } }` renames the key: `{ waniwani: { serverUrl } }`. `getServerUrl()` reads `window.waniwani`, so the test keeps working.
   - **Module mocks.** A test that mocks `@waniwani/kit/web` with a fixed list of exports (`mock.module(...)` in Bun, `vi.mock(...)` in Vitest) adds `getServerUrl: () => ""` (or the URL the test expects), or the code under test fails to import it.
   - **Log assertions.** A test that filters `[skybridge]` lines (the old tool-result size warning) filters on `estimated model-visible tokens` instead: the kit prints that warning as `[waniwani] Tool "<name>" returned <n> estimated model-visible tokens`. Do not filter on `[waniwani]` alone, which other kit and SDK logs share.
   - **Tracking in a widget.** Replace `from "@waniwani/sdk/mcp/react/skybridge"` with `from "@waniwani/kit/web"`. If the file already imports from `@waniwani/kit/web`, merge the two imports.

     ```bash
     grep -rl "@waniwani/sdk/mcp/react/skybridge" --exclude-dir=node_modules --exclude-dir=.waniwani --exclude-dir=.agents --exclude-dir=.claude . \
       | xargs sed -i.bak 's#@waniwani/sdk/mcp/react/skybridge#@waniwani/kit/web#g'
     ```
   - **Type declarations.** Delete any `interface Window { skybridge: … }` the app declares.
   - **Dependencies.** If `package.json` declares `skybridge` or `@skybridge/devtools`, remove both.
   - **Comments, READMEs and `.env.example`** that name `window.skybridge` or the Skybridge devtools: point them at `getServerUrl()` and `waniwani dev`.

   Delete the `*.bak` files once the diff looks right (`find . -name '*.bak' -not -path './node_modules/*' -delete`).
3. Imports from `skybridge/web` move to `@waniwani/kit/web`. Most names are the same; these change:

   | From `skybridge/web` | In `@waniwani/kit/web` |
   | --- | --- |
   | `useToolInfo()` for the tool's output or input | `useWidget(widget).data`, with the widget's `defineWidget` contract |
   | `useToolInfo().responseMetadata` | `useToolResponseMetadata()` |
   | `useViewState` | `useWidgetState` |
   | `VIEW_CONTEXT_KEY` | the string `"__view_context"` |
   | `SET_GLOBALS_EVENT_TYPE`, `TOOL_RESPONSE_EVENT_TYPE` | the strings `"openai:set_globals"`, `"openai:tool_response"` |
   | `useHostInfo`, `useHostContext` | `useLayout()` and `useUser()` |
   | `createStore` | `useWidgetState()` |
   | `AppsSdkBridge`, `McpAppBridge`, `SetGlobalsEvent`, `generateHelpers`, `getAdaptor`, `useAppsSdkContext`, `useMcpAppContext`, `useRegisterViewTool` | no replacement: remove the code that uses them |

   `DataLLM`, `useCallTool`, `useDisplayMode`, `useDownload`, `useFiles`, `useLayout`, `useOpenExternal`, `useRequestClose`, `useRequestModal`, `useRequestSize`, `useSendFollowUpMessage`, `useSetOpenInAppUrl`, `useUser`, `NotSupportedError` and `mountView` keep their names: only the import path changes.
4. Test harnesses: a test that does `registerApp(new McpServer(...))` with `McpServer` from `skybridge/server` builds the server from the kit instead:

   ```ts
   import { AppServer } from "@waniwani/kit/server";

   const server = new AppServer({ name: "my-app", version: "1.0.0" }, { capabilities: {} });
   await registerApp(server);
   ```

   Its MCP SDK server is `server.mcp` and its Express app is `server.express`. A harness that connected the old server to a transport itself calls `server.mcp.connect(transport)` and `server.mcp.close()`: `AppServer` keeps its own `connect` private and has no `close`.
5. Delete `.waniwani/` so the next build starts from the new project files.
6. If the repo was ejected, run `npx @waniwani/kit@2 eject --out <dir>` from the original app folder and replace the ejected tree with the result.
7. Install, then check, build and test:

```bash
bun install
bunx waniwani check && bunx waniwani build
bun run typecheck && bun test
```

The migration is done when the search in step 2 finds nothing outside comments you chose to keep, the build and tests pass, and a `waniwani dev` session renders every widget as before: check one widget that calls the app's own endpoints or loads its own images or fonts, since those use the server URL.

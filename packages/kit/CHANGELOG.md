# @waniwani/kit

## 2.2.0

### Minor Changes

- [#251](https://github.com/WaniWani-AI/sdk/pull/251) [`1c50112`](https://github.com/WaniWani-AI/sdk/commit/1c501126f8142c7466f9aca1c4a23579992bd0c5) Thanks [@Scythe14](https://github.com/Scythe14)! - `waniwani check` reads the state fields of each flow, in an app on `@waniwani/sdk` 1.2 or later. It warns when a flow marks no field `prefillable()`, and when a marked field has a name that looks personal (an email, a license plate, a tax id). It fails, and so does `waniwani build`, when a flow collects a card number, a CVV, a social security number or a password: OpenAI's plugin guidelines forbid an app to ask for them.

## 2.1.0

### Minor Changes

- [#263](https://github.com/WaniWani-AI/sdk/pull/263) [`870d9fb`](https://github.com/WaniWani-AI/sdk/commit/870d9fbd0de86164de06e1ec9749ce3300f91c24) Thanks [@reztin](https://github.com/reztin)! - Every app answers `GET /health` with `200 {"status":"ok"}`, for a load balancer or a container orchestrator.
  
  The Docker image installs the versions your lockfile names. `waniwani build` copies `package.json` and `bun.lock` or `package-lock.json` into `.waniwani/lockfile/`, and the generated `Dockerfile` installs from them, so two builds of the same commit get the same dependencies. Commit your lockfile to get this. Without one, the image installs the newest versions in range, as before. The commands do not change: `waniwani build`, then `docker build .waniwani`.

### Patch Changes

- [#254](https://github.com/WaniWani-AI/sdk/pull/254) [`dab40e2`](https://github.com/WaniWani-AI/sdk/commit/dab40e21f7f81e628e84ededdf7ed76e034a2de0) Thanks [@Scythe14](https://github.com/Scythe14)! - `waniwani init` starts a new app on the newest SDK 1.x (`^1.0.2` today). Kit 2.0.0 and 2.0.1 wrote `@waniwani/sdk: ^0.25.0`, one major behind, because init followed npm only inside the major of the kit's peer floor. The floor stays `>=0.25.0`, so an existing app on SDK 0.25 can still take this kit release. A new `scaffoldDependencies` field in the kit's `package.json` names the major a new app starts on.

## 2.0.1

### Patch Changes

- [#249](https://github.com/WaniWani-AI/sdk/pull/249) [`46a70fc`](https://github.com/WaniWani-AI/sdk/commit/46a70fc53fd1443eb5c6c6b57a525462cdb47447) Thanks [@Scythe14](https://github.com/Scythe14)! - `waniwani dev` keeps hot reload when you edit a widget. Each save used to rewrite every file in `.waniwani/`, which restarted the dev server and made the widget frame reload itself. In a host that writes the widget into its frame, such as the platform playground in Local mode, the widget then went blank until the next tool call. A save now rewrites only the files it changed, so a widget edit updates the widget in place. Editing a tool or flow still restarts the server, as before. Nothing to change in your app.

## 2.0.0

### Major Changes

- [#244](https://github.com/WaniWani-AI/sdk/pull/244) [`0a0dfea`](https://github.com/WaniWani-AI/sdk/commit/0a0dfea397b295442d0b37d3ee2573f5abc27805) Thanks [@Scythe14](https://github.com/Scythe14)! - Kit 2 drops every name that came from Skybridge. Widgets read the server URL with `getServerUrl()` (new, usable outside components) or `useServerUrl()` from `@waniwani/kit/web`, and the widget page sets `window.waniwani` instead of `window.skybridge`. The `skybridge/web` import alias is gone: import from `@waniwani/kit/web`, including `useWaniwani` in place of the SDK's `@waniwani/sdk/mcp/react/skybridge` adapter. The widget's handshake name is `waniwani-kit`, and widget state outside ChatGPT is saved under `ww:`; state saved by 1.x still reads back. The `migrate-waniwani-kit-1-to-2` skill has a replacement for each name: `npx skills add WaniWani-AI/sdk -s migrate-waniwani-kit-1-to-2`.

- [#244](https://github.com/WaniWani-AI/sdk/pull/244) [`0a0dfea`](https://github.com/WaniWani-AI/sdk/commit/0a0dfea397b295442d0b37d3ee2573f5abc27805) Thanks [@Scythe14](https://github.com/Scythe14)! - The kit now builds and serves your app with its own runtime. The MCP server, widget bundling, the dev server and the Vercel and Docker output all come from `@waniwani/kit`, with fewer third-party dependencies. Tools, widgets, flows and endpoints need no change, and every tool, resource and widget answers hosts exactly as before.
  
  - The project files ship inside the package; no template is downloaded at build time. `--template` and `WANIWANI_TEMPLATE` are refused.
  - `waniwani init --host` takes `vercel`, `container` (Docker) or `none`, and refuses any other value.
  - An ejected project is a plain Vite and MCP SDK project. Eject again to pick up 2.0.
  - Widget code that used a Skybridge name (`window.skybridge`, `skybridge/web`, the SDK's Skybridge adapter) moves to `@waniwani/kit/web`, with a replacement for each name in the migration skill.
  - Claude's widget domain is derived from the server's own URL. A server behind a proxy that forwarded its public URL in a header gets a new widget domain in Claude.
  
  Migrate with `npx skills add WaniWani-AI/sdk -s migrate-waniwani-kit-1-to-2`.

## 2.0.0-beta.1

### Major Changes

- [#245](https://github.com/WaniWani-AI/sdk/pull/245) [`eceea9c`](https://github.com/WaniWani-AI/sdk/commit/eceea9cc86470e242b379c4152e0bcfd36d91d62) Thanks [@Scythe14](https://github.com/Scythe14)! - Kit 2 drops every name that came from Skybridge. Widgets read the server URL with `getServerUrl()` (new, usable outside components) or `useServerUrl()` from `@waniwani/kit/web`, and the widget page sets `window.waniwani` instead of `window.skybridge`. The `skybridge/web` import alias is gone: import from `@waniwani/kit/web`, including `useWaniwani` in place of the SDK's `@waniwani/sdk/mcp/react/skybridge` adapter. The widget's handshake name is `waniwani-kit`, and widget state outside ChatGPT is saved under `ww:`; state saved by 1.x still reads back. The `migrate-waniwani-kit-1-to-2` skill has a replacement for each name: `npx skills add WaniWani-AI/sdk -s migrate-waniwani-kit-1-to-2`.

## 2.0.0-beta.0

### Major Changes

- [#239](https://github.com/WaniWani-AI/sdk/pull/239) [`5cf22b7`](https://github.com/WaniWani-AI/sdk/commit/5cf22b739d3db66e142c3b479f297e68832f9ffb) Thanks [@Scythe14](https://github.com/Scythe14)! - The kit now builds and serves your app with its own runtime. The MCP server, widget bundling, the dev server and the Vercel and Docker output all come from `@waniwani/kit`, with fewer third-party dependencies. Tools, widgets, flows and endpoints need no change, and every tool, resource and widget answers hosts exactly as before.
  
  - The project files ship inside the package; no template is downloaded at build time. `--template` and `WANIWANI_TEMPLATE` are refused.
  - `waniwani init --host` takes `vercel`, `container` (Docker) or `none`, and refuses any other value.
  - An ejected project is a plain Vite and MCP SDK project. Eject again to pick up 2.0.
  - Widget code that imports from `skybridge/web` keeps working for the names the kit's runtime serves; the migration lists the ones it does not, and what replaces them.
  - Claude's widget domain is derived from the server's own URL. A server behind a proxy that forwarded its public URL in a header gets a new widget domain in Claude.
  
  Migrate with `npx skills add WaniWani-AI/sdk -s migrate-waniwani-kit-1-to-2`.

## 1.1.1

### Patch Changes

- [#225](https://github.com/WaniWani-AI/sdk/pull/225) [`4191079`](https://github.com/WaniWani-AI/sdk/commit/41910790afc1d96631f09e15016e6d47c5f95be8) Thanks [@reztin](https://github.com/reztin)! - `/mcp` answers CORS preflights and returns `Access-Control-Allow-Origin`, so a host that connects from a browser can reach the server. Widget HTML starts with `<!doctype html>`, so every host renders it in standards mode.

## 1.1.0

### Minor Changes

- [#220](https://github.com/WaniWani-AI/sdk/pull/220) [`62c2d67`](https://github.com/WaniWani-AI/sdk/commit/62c2d6768ffc0c683e58cfa26b473136cbb4bf64) Thanks [@reztin](https://github.com/reztin)! - `defineApp({ favicon })` takes the app's icon as SVG markup and serves it at `/favicon.svg`, with `/favicon.ico` redirecting to it. An MCP directory reads the icon from the server's origin, and a submission audit flags an origin without one.

## 1.0.0

### Major Changes

- [`4672a13`](https://github.com/WaniWani-AI/sdk/commit/4672a132a865493e4a4d7aa1103f0dbbb02ca056) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - First stable release. The kit follows semver from 1.0.0, so a breaking change to the `waniwani` CLI or to the runtime API ships only in a major release.
  
  Changes since 0.8.0:
  
  - The `@waniwani/sdk` peer range is `>=0.25.0` (it was `>=0.24.0`), and SDK 1.x is inside it. An app on SDK 0.24.x upgrades the SDK first, with the `migrate-waniwani-sdk-0.24-to-0.25` skill: `npx skills add Waniwani-AI/sdk -s migrate-waniwani-sdk-0.24-to-0.25`.
  - A Vercel build passes when a dependency imports an optional peer that the app does not install. posthog-node 5.56.1 and later import `@opentelemetry/api` this way, and every kit app without it failed to build.
  - The kit publishes from the WaniWani-AI/sdk repository, under `packages/kit`.
  
  An app already on `@waniwani/sdk` 0.25.0 or later upgrades with no code change.

### Minor Changes

- [#184](https://github.com/WaniWani-AI/sdk/pull/184) [`3efe2f8`](https://github.com/WaniWani-AI/sdk/commit/3efe2f8f4b8a648c161b41cd2dadaeca91c302e6) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - The kit's `waniwani` CLI answers the platform commands of `@waniwani/cli`, which it now depends on: `login`, `logout`, `switch [org]` and `connect`. In a kit app whose `waniwani.json` names an agent, `waniwani dev` also opens the agent's tunnel on the dev server's port, registers a dev session and opens the hosted playground. `--no-connect` turns that off, `--connect` links an app that has no `waniwani.json` yet, and `--port <n>` and `--region us|eu` are new.
  
  An app needs no change. An app that has `@waniwani/cli` in its own dependencies can keep it or drop it: both packages install a `waniwani` binary, and both answer every command the same way.

### Patch Changes

- Updated dependencies [[`3efe2f8`](https://github.com/WaniWani-AI/sdk/commit/3efe2f8f4b8a648c161b41cd2dadaeca91c302e6)]:
  - @waniwani/cli@0.2.0

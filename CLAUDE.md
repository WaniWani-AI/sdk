# Waniwani SDK

SDK for [app.waniwani.ai](https://app.waniwani.ai) — open-source flow engine plus optional hosted tier for tracking, KB, and chat.

The repo is a bun workspace with four published packages, two private packages and one example app:

- `packages/sdk` → `@waniwani/sdk`: flows, KV stores, tracking, KB, documents, `withWaniwani`, `useWaniwani`.
- `packages/chat` → `@waniwani/chat`: the chat widget, React components and `embed.js` in one package.
- `packages/kit` → `@waniwani/kit`: the `waniwani` CLI and the shared server runtime that build an MCP app from a folder of tools, widgets and flows. It has `@waniwani/sdk` as a peer and compiles against the workspace SDK. Its own conventions are in `packages/kit/CLAUDE.md`.
- `packages/cli` → `@waniwani/cli`: the platform commands (`login`, `logout`, `switch`, `connect`, and a `dev` that runs any MCP server behind the agent's tunnel and opens the hosted playground), for servers that are not kit apps. Its only dependencies are `@clack/prompts` and `dotenv`; keep it small. The kit depends on it: both packages install a `waniwani` binary, the kit hands the platform commands to `runPlatform`, and the cli hands the kit's commands (and `dev` in a kit app) to the kit the app installed (`packages/cli/src/kit.ts`). It follows the kit's code style and Biome override.
- `packages/mcp-sandbox` → `@waniwani/mcp-sandbox`, private and never published: the sandbox host for MCP App widgets (`sandbox.waniwani.tools`), deployed as its own Vercel project. The chat's opt-in `mcp.sandboxUrl` points at its proxy page. Its `README.md` explains the two frames.
- `packages/core` → `@waniwani/core`, private and never published: the wire contract both sides share (`shared/*`, the WebMCP bridge and types, the tracking client and types, the document and KB types). tsup inlines it into both packages, code and `.d.ts`. `packages/chat` imports nothing outside itself except `@waniwani/core`; keep it that way.
- `packages/kit/examples/oney`: a private example app built with the kit. The kit's template contract generates, serves and ejects it.

## This repo is public

Anyone can read this repo, its pull requests, issues, commits, changesets, changelogs and code comments. Never write a person's name in any of them, and never name a customer, a prospect or a partner company. Write "a customer" or "a teammate" instead. Leave out links to internal tools too (Slack threads, Linear tickets, Notion pages, app admin pages, Claude session links). A PR opened from Slack gets a "Requested by" line and a thread link at the top of its body: delete both before you push.

## Public API tiers

The SDK ships two public tiers plus a private one. The legacy tier was removed in 0.20.0: no `src/legacy/`, no re-exports, no entry point serving it.

### OSS (no API key required)

Truly open source. Works standalone with any state backend.

- `createFlow`, `StateGraph`, `START`, `END`, `redacted`, `neverPrefilled`, `prefillable`, `createFlowTestHarness` from `@waniwani/sdk/mcp`
- `KvStore` interface, `MemoryKvStore` from `@waniwani/sdk/mcp`

`createFlow().compile()` requires either an explicit `{ store }` OR `WANIWANI_API_KEY`. With neither, it throws at compile time with a clear migration message.

### Free tier (one env var: `WANIWANI_API_KEY`)

Same SDK, hosted features added when the key is present.

- `WaniwaniKvStore` (hosted flow state) — used by `createFlow` default when key is set
- `waniwani()`, `tracking/*`, `createFrontendClient`, `EVENT_TYPES`, `withWaniwani`, `createTrackingRoute`, `widget-token`, `extractScopedClient` / `SCOPED_CLIENT_KEY` from `@waniwani/sdk` and `@waniwani/sdk/mcp`
- `createKbClient` from `@waniwani/sdk/kb`
- `useWaniwani` from `@waniwani/sdk/mcp/react` (also OSS — degrades to no-op without config; BYO endpoint also supported). Host-agnostic: takes the tool-response `_meta` as data via the `toolResponseMetadata` option, or an explicit `{ endpoint, source }`; it opens no host connection and reads no React context. Returns `{ sessionId, track, identify, flush }` where `track` is the same typed `TrackFn` as the server client; emits one `widget_render` automatically.
- `useWaniwani` from `@waniwani/kit/web` — the kit's widget hook: reads the tool result's `_meta` from the kit's runtime and feeds it to the core hook, so kit widgets call `useWaniwani()` bare. The SDK's old `@waniwani/sdk/mcp/react/skybridge` adapter is deprecated, does not build in a kit 2 app, and is removed in SDK 2.0.0 together with its optional `skybridge` peer. Never use it in new code or docs.
- `WaniwaniChat` (hosted React chat — recommended), themes, `embed.js` (IIFE for non-React hosts), `styles.css` from `@waniwani/chat`. Both expose host-page tracking: `WaniWani.chat.track` / `.identify` on the embed global, `track` / `identify` on the `ChatHandle` ref.
- `ChatEmbed` from `@waniwani/chat` — bare-bones bring-your-own-backend primitive (no `track`/`identify`). Exposed but **not** the recommended path for new code; reach for it only when self-hosting the chat backend.
- `@waniwani/sdk` carries no chat code from 1.0.0: `@waniwani/sdk/chat` and `@waniwani/sdk/chat/styles.css` are gone, and the SDK has no dependency on `@waniwani/chat`. One file stays: `@waniwani/sdk/dist/chat/embed.js`, a 600-byte forwarder (`packages/sdk/src/chat/embed-forwarder.ts`) that loads `@waniwani/chat@1`'s embed for pages that still use the old CDN URL. 2.0.0 removes it. Never use it in new code or docs.

Tracking is one client on four surfaces (server `waniwani()`, scoped client in handlers/flows, `useWaniwani()` in widgets, `chat.track` on chat host pages); all except the top-level server client attach session identity automatically. The scoped client exposes `sessionId`; identity accepted by ingest is `sessionId` OR `externalUserId` OR `visitorId`. `withWaniwani` injects the widget tracking config under `_meta["waniwani/widget"]`.

`withWaniwani` is no-key-safe: it wraps tools and bridges session metadata even without an API key, and its own auto-captured `tool.called` events are internally guarded (`safeTrack`). User-initiated tracking calls are **not**: `client.track.*`, `identify()`, and the scoped client throw `WANIWANI_API_KEY is not set` when no key is configured.

### Internal (not part of the public API)

`@waniwani/sdk/internal` is a private entry point for the Waniwani platform (app.waniwani.ai) to reuse SDK primitives that should not be exposed to third-party consumers. **Never document these in user-facing docs. Never suggest them for new code outside the Waniwani monorepo.**

- `replayScenario`, `ConversationTurnResult`, `ConversationResult`, `EvalScenario`, `ChatResult`, `ToolCallTrace`, `TurnAssertion`, `EvalScenarioType` from `@waniwani/sdk/internal` — replay a recorded UIMessage conversation against an MCP-backed chat server. Used by the compliance/evals features in the app.

The old `@waniwani/sdk/evals` public entry (with `chat`, `conversation`, `saveScenario`, `loadScenarios`, `braintrust`/`autoevals` scorers) was removed and is **not** restored at `/internal` — only the surface the app actually uses.

## Project structure

```
packages/
├── sdk/                      # @waniwani/sdk
│   ├── src/
│   │   ├── index.ts          # waniwani() client, defineConfig, WaniWaniError
│   │   ├── waniwani.ts
│   │   ├── tracking/         # Server tracking client (free tier)
│   │   ├── kb/               # Knowledge base (free tier)
│   │   ├── documents/        # Documents client (free tier)
│   │   ├── internal/         # Private surface for app.waniwani.ai (replayScenario)
│   │   ├── webmcp/           # widget-step: the server side of WebMCP
│   │   ├── chat/             # dist/chat/embed.js forwarder to @waniwani/chat (removed in 2.0.0)
│   │   └── mcp/
│   │       ├── index.ts      # Public exports for @waniwani/sdk/mcp
│   │       ├── server/
│   │       │   ├── flows/    # OSS: createFlow, StateGraph
│   │       │   ├── kv/       # OSS interface + MemoryKvStore + WaniwaniKvStore
│   │       │   ├── with-waniwani/ # Free tier wrapper (no-key safe)
│   │       │   ├── tracking-route.ts
│   │       │   ├── widget-token.ts
│   │       │   └── scoped-client.ts
│   │       └── react/        # useWaniwani (+ the deprecated adapter removed in 2.0.0)
│   ├── evals/flows/          # Live-model flow eval (release gate)
│   └── scripts/              # Post-build: check the browser bundle
├── chat/                     # @waniwani/chat
│   ├── src/                  # Free tier chat widget (WaniwaniChat, ChatEmbed, embed/ for embed.js)
│   ├── scripts/              # Post-build: inline CSS into embed.js, check the browser bundle
│   └── .storybook/
├── core/                     # @waniwani/core (private): shared/, webmcp/, tracking/, documents/, kb/types
├── mcp-sandbox/              # @waniwani/mcp-sandbox (private): the sandbox host Vercel project
├── cli/                      # @waniwani/cli: platform commands, and the library the kit imports (src/lib.ts)
└── kit/                      # @waniwani/kit: the `waniwani` CLI (cli/) and server runtime (src/)
    ├── templates/starter/    # The app `waniwani init` copies out
    ├── examples/oney/        # Private example app on the kit, built by the contract
    ├── scripts/              # Template contract, pin bumps, MCP probe
    └── ci/                   # The contract workflow that runs in mcp-distribution-template
.changeset/                   # Changesets config and pending changesets (see its README.md)
```

Each package has its own `package.json`, `tsconfig.json` (extends `tsconfig.base.json`) and, for the published two, `tsup.config.ts`. One `biome.json`, one `lefthook.yml` and one `bun.lock` at the root. Import core modules as `@waniwani/core/<path>` (for example `@waniwani/core/tracking/frontend`), never by a relative path across packages. The kit, its example app included, keeps its own Biome style (100 columns, no `useBlockStatements`) through an override in `biome.json`, and the kit compiles with the TypeScript 6 in its own dependencies.

## Usage

OSS — no API key:

```ts
import { createFlow, MemoryKvStore, START, END } from "@waniwani/sdk/mcp";
import { z } from "zod";

const flow = createFlow({ id: "demo", title: "Demo", description: "…", state: { v: z.string() } })
  .addNode("done", () => ({ v: "ok" }))
  .addEdge(START, "done")
  .addEdge("done", END)
  .compile({ store: new MemoryKvStore() });
```

Free tier — with API key:

```ts
// WANIWANI_API_KEY=wwk_... in env
const flow = createFlow({ /* …same… */ }).compile(); // hosted flow state, automatic
```

## Commands

**Only use `bun`.**

All commands run from the repo root unless noted.

- Build: `bun run build` (every published package, in dependency order: chat, sdk, cli, kit)
- Dev: `bun run --cwd packages/sdk dev`
- Typecheck: `bun run typecheck` (core, chat, SDK, kit). Run it after `bun run build`: the kit reads the SDK's built types, and its starter template reads the kit's.
- Lint: `bun run lint`
- Test: `bun test` (every package)
- Storybook: `bun run storybook`
- Flow eval (live models through the AI Gateway, costs tokens): `bun run eval:flows`. The `flow-eval` job in `release.yml` runs it with `--sdk local,<version on npm> --fail-on-regression` before every publish that contains `@waniwani/sdk`, and a regression stops the publish. See `packages/sdk/evals/flows/README.md`.
- Kit template contract (slow): `bun run contract`. It builds the SDK and the kit, generates `packages/kit/examples/oney` against the pinned template, serves it, calls every tool, then ejects it and installs the result with plain npm. CI runs it on every PR.
- Changeset: `bun changeset` in any PR that changes a published package (see below)
- Pre-commit: always run `bun biome check . --fix`

## Releasing (version bumps)

**A feature/fix PR must NEVER bump a version.** It adds a changeset instead: run `bun changeset` and commit the `.changeset/*.md` file it writes, which names each package the PR releases, its semver bump, and a changelog line written for someone upgrading. Never edit a `version` field or a package's `CHANGELOG.md` by hand, and never add a docs changelog `## <version>:` section before the Version Packages PR proposes that version. Tests, CI and repo docs need no changeset. `packages/core` is never released on its own: tsup inlines it into both packages, so a change there names `@waniwani/sdk`, `@waniwani/chat`, or both.

Changesets does the bump (`.changeset/config.json`, `.github/workflows/release.yml`). Each push to `main` that carries changesets updates one PR, `chore(release): version packages`, on the `changeset-release/main` branch. That PR bumps each package by its highest pending bump, writes each package's `CHANGELOG.md` and refreshes `bun.lock`. Merging it is the release. When the release contains `@waniwani/sdk`, the `flow-eval` job runs the flow eval against the version on npm first, and a regression publishes nothing. Then the workflow publishes each bumped package to npm through trusted publishing, tags it (`@waniwani/sdk@<version>`, `@waniwani/chat@<version>`, `@waniwani/kit@<version>`, `@waniwani/cli@<version>`) and creates its GitHub release. SDK and chat releases up to 1.0.0 carry the older tags `v<version>` and `chat-v<version>`; kit releases up to 0.8.0 were tagged in the archived WaniWani-AI/kit repo, and cli releases up to 0.1.15 in WaniWani-AI/cli. One Version Packages PR can release several packages. An SDK release does not bump the kit on its own: the kit's peer range (`>=0.25.0`) still covers it, and `onlyUpdatePeerDependentsWhenOutOfRange` in `.changeset/config.json` keeps Changesets from bumping a peer dependent whose range still holds.

For a beta line, use the `beta` branch in Changesets pre mode: its releases count up (`1.3.0-beta.0`, `1.3.0-beta.1`) under the `beta` dist-tag, through the same Version Packages PR flow. `.changeset/README.md` has the steps to enter and exit pre mode. For a one-off build of any branch, run the Release workflow by hand on a branch that has a changeset and pick `beta` or `alpha`: it publishes a snapshot such as `1.3.0-beta-20261105101500` under that dist-tag and leaves `latest` alone. Only admins can run it.

Both packages follow semver from 1.0.0: **a breaking change to the public API needs a major bump** (a `major` changeset), and every breaking change is a migration our users have to do. The rule: no user should have to figure out an upgrade by hand. Whenever a release contains a breaking change, ship the migration alongside it so an agent can auto-apply it in one pass.

**Every breaking change in a version bump must ship all three:**

1. **A changelog entry** — a `## <version>:` section in the docs repo (`docs/docs/sdk/changelog.mdx`, published at [docs.waniwani.ai/sdk/changelog](https://docs.waniwani.ai/sdk/changelog)) with a before/after and a mechanical, agent-applicable migration (a codemod recipe, not prose). Add it to the "Breaking changes at a glance" table too, and **link the version-specific migration skill from the section** (a `<Tip>` with the `npx skills add ... -s migrate-waniwani-sdk-<from>-to-<to>` command) so a reader can run it, not just read it.
2. **A version-specific migration skill** — `skills/migrate-waniwani-sdk-<from>-to-<to>/SKILL.md`, self-contained to that one hop (the Vercel `migrate-*`-per-major pattern), ending on `bun run typecheck && bun test`. Copy the newest existing one as the template and link it from `skills/waniwani-sdk/SKILL.md`. This is the offline, applyable form of the changelog entry: a user's agent must be able to migrate from it alone, with no network fetch.
3. **A `@deprecated` shim where feasible** — keep the old shape working with a `@deprecated` notice naming the removal version, so the bump isn't a hard cliff. Not always possible (a surface that never worked is deleted outright).

This is a standing obligation, not a per-release decision: the `.claude/skills/release-migration/` skill walks through cutting a release this way, and the user-facing upgrade path is the hosted changelog plus the per-hop migration skills. If you add a `major` changeset, you are not done until the changelog entry and the `migrate-waniwani-sdk-<from>-to-<to>` skill both exist and cross-link, and the changeset summary links the skill. Both land before anyone merges the Version Packages PR that carries the major. The same discipline applies at every future version (0.15, 1.0, 15.0): a version bump always ships its migration, and the changelog always points at the skill that applies it.

## Skills (kept in sync with source)

When changing the public API or behavior, **always update the corresponding skill docs**.

### Internal skills (`.claude/skills/`, for future Claude inside this repo)

- `create-flow-app/SKILL.md` — OSS-first flow scaffolding
- `knowledge-base/SKILL.md` — KB setup (free tier)
- `visualize-flow/SKILL.md` — Mermaid diagrams from `createFlow`
- `translations/SKILL.md` — app translations
- `release-migration/SKILL.md` — cut a version bump that ships its own migration (changelog + per-hop migration skill + deprecation shim)
- (`create-mcp-app` and `mcp-server` were removed — they taught the legacy `createTool`/`createResource` patterns)

### External skills (`skills/`, published to skills.sh)

Target SDK **users**, not SDK developers.

**`waniwani-sdk/SKILL.md` carries no reference material of its own.** It is a router: a short tier summary, the common mistakes, and a map of which [docs.waniwani.ai](https://docs.waniwani.ai/sdk/introduction) page to fetch for what. There is no `references/` directory, and no new one should be created. API shapes, option names, event properties, and version behavior live in the docs repo at `/Users/maximeantoine/Projects/WaniWani/docs/docs/sdk/`, which is the single source of truth. **When you change the public API or behavior, update the matching docs page there**, and update `waniwani-sdk/SKILL.md` only if the map, the tier split, or a common mistake changed.

| Source area | Docs page to update (`docs/docs/`) |
|---|---|
| `packages/sdk/src/mcp/server/flows/` | `sdk/flows/*.mdx`, `sdk/reference/flow-tool-contract.mdx` |
| `packages/sdk/src/tracking/`, `packages/core/src/tracking/` + `packages/sdk/src/mcp/server/scoped-client.ts` | `sdk/tracking/*.mdx`, `sdk/reference/event-schema.mdx` |
| `packages/sdk/src/mcp/server/kv/` | `sdk/flows/kv-store.mdx`, `sdk/reference/kv-store-api.mdx` |
| `packages/sdk/src/kb/` | `sdk/knowledge-base/overview.mdx` |
| `packages/chat/src/` | `sdk/chat/embed.mdx`, `sdk/chat/react.mdx` |
| Setup / env vars / entry points | `sdk/configuration/*.mdx`, `sdk/reference/entry-points.mdx` |
| Self-hosting | `sdk/deployment/self-hosting.mdx` |
| Version upgrades / migrations | `sdk/changelog.mdx`, plus a `migrate-waniwani-sdk-<from>-to-<to>` sibling skill per hop |

Adding a docs page means adding it to `docs/docs/llms.txt` and to the map in `waniwani-sdk/SKILL.md`.

**Standalone sibling skills exist only for directly invocable workflows.** Current siblings: `instrument-tracking` (auto-instrument funnel events across flows), `audit-tracking` (read-only audit: verify only defined events are used, report missing funnel events) and per-version migration skills named `migrate-waniwani-sdk-<from>-to-<to>` (e.g. `migrate-waniwani-sdk-0.15-to-0.16`). Each sibling is self-contained and fetches the live docs for anything that can drift. Migration skills are **version-specific**, one per version hop, mirroring how Vercel ships a `migrate-*` skill per major: a user invokes exactly the skill for their jump and gets that jump's complete migration, with no version-delta logic to reason about. Before adding a new sibling skill, default to a docs page plus a row in the SKILL.md map; a sibling is justified only when users should invoke it by name (`npx skills add Waniwani-AI/sdk -s <skill>`).

Guided playbooks that walk a user through a multi-step build (init a project, create a first flow, tunnel a dev server) stay in `waniwani-sdk/scripts/*.md`. They are procedures, not reference.

**Every version bump that breaks the public API adds a new `migrate-waniwani-sdk-<from>-to-<to>` sibling skill** alongside the changelog entry required by the release rule above.

## CSS / Tailwind

All Tailwind classes in `packages/chat/src/` use the `ww` prefix (e.g. `ww:flex`, `ww:bg-primary`). This prevents the SDK's styles from leaking into host applications.

- Prefix is configured via `@import "tailwindcss" prefix(ww);` in `packages/chat/src/tailwind.css`
- `cn()` in `packages/chat/src/lib/utils.ts` joins classes without conflict resolution, the same in React and in `embed.js`, so both render the same classes. Don't pass two `ww:` utilities for the same property and expect the second to win
- Always use the `ww:` prefix when adding new Tailwind classes in chat components
- Theme CSS variables are prefixed too: `--color-*` becomes `--ww-color-*` in generated CSS

## Design principles

- **OSS first, hosted opt-in.** Anything documented for new code should work without an API key, or clearly state that the key is required and explain what it unlocks.
- Zero runtime dependencies on the core path.
- Serverless-first (<5KB core bundle). The chat lives in `@waniwani/chat` so a server install never downloads it.
- Type-safe end-to-end (Zod state schemas, inferred node contexts).

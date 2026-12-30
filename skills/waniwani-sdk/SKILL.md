---
name: waniwani-sdk
description: "MCP distribution SDK: build sales funnels, lead generation, booking flows, insurance quote flows, pricing quote flows, and any multi-step conversational MCP app with @waniwani/sdk. Open source createFlow engine (no API key required) with pluggable state backends (in-memory, Redis, Upstash, Cloudflare KV, DynamoDB, or hosted). Optional free tier adds a revenue-first event taxonomy (track leads, prices shown/compared, options selected, and conversions — including off-platform purchases), funnel analytics, knowledge base, and a chat widget. Trigger when the user wants to add an MCP funnel, sales funnel, lead gen flow, booking flow, quote flow, knowledge base / FAQ tool, or embedded chat to an MCP server — or to instrument tracking on a @waniwani/sdk app: emit or track events, record a conversion or revenue, attribute an off-platform purchase back to a lead, or measure where users drop off in a funnel."
license: MIT
metadata:
  author: Waniwani
---

# Waniwani SDK (`@waniwani/sdk`)

The MCP distribution SDK. Build sales funnels, lead generation, booking, insurance quote, and pricing quote apps on top of your MCP server.

## Read the docs before you write code

**This file is a map, not a manual.** The full, current documentation lives at
[docs.waniwani.ai/sdk/introduction](https://docs.waniwani.ai/sdk/introduction) and it is the only
source of truth for API shapes, option names, event properties, and version behavior. The SDK is
`0.x` and moves fast, so anything you remember about it may already be wrong.

Before you answer an API question or write a line of `@waniwani/sdk` code, **fetch the relevant docs
page** from the map below. When this file and the docs disagree, the docs win.

If you can fetch only one thing, fetch [docs.waniwani.ai/llms.txt](https://docs.waniwani.ai/llms.txt):
it is the complete page index, always current, and cheap to read.

## Where things live in the docs

| You want to... | Fetch |
|---|---|
| Understand what the SDK is and pick a path | [/sdk/introduction](https://docs.waniwani.ai/sdk/introduction) |
| Get something running end to end | [/sdk/quickstart](https://docs.waniwani.ai/sdk/quickstart) |
| Install the package, pick an entry point | [/sdk/configuration/installation](https://docs.waniwani.ai/sdk/configuration/installation), [/sdk/reference/entry-points](https://docs.waniwani.ai/sdk/reference/entry-points) |
| Get a free API key | [/sdk/configuration/api-key](https://docs.waniwani.ai/sdk/configuration/api-key) |
| Learn the flow engine | [/sdk/flows/overview](https://docs.waniwani.ai/sdk/flows/overview), then [architecture](https://docs.waniwani.ai/sdk/flows/architecture), [state](https://docs.waniwani.ai/sdk/flows/state), [nodes](https://docs.waniwani.ai/sdk/flows/nodes), [edges](https://docs.waniwani.ai/sdk/flows/edges), [interrupts](https://docs.waniwani.ai/sdk/flows/interrupts), [register](https://docs.waniwani.ai/sdk/flows/register) |
| Open a flow with an introduction or a GDPR notice | [/sdk/flows/intro](https://docs.waniwani.ai/sdk/flows/intro) |
| Plug in Redis / Upstash / Cloudflare KV / DynamoDB | [/sdk/flows/kv-store](https://docs.waniwani.ai/sdk/flows/kv-store), [/sdk/reference/kv-store-api](https://docs.waniwani.ai/sdk/reference/kv-store-api) |
| Build a specific funnel | [/sdk/guides/funnels](https://docs.waniwani.ai/sdk/guides/funnels), then [sales-funnel](https://docs.waniwani.ai/sdk/guides/sales-funnel), [lead-generation](https://docs.waniwani.ai/sdk/guides/lead-generation), [booking](https://docs.waniwani.ai/sdk/guides/booking), [insurance-quote](https://docs.waniwani.ai/sdk/guides/insurance-quote) |
| See a full worked example | [/sdk/guides/pet-insurance](https://docs.waniwani.ai/sdk/guides/pet-insurance) |
| Deploy, or self-host with no API key | [/sdk/deployment/overview](https://docs.waniwani.ai/sdk/deployment/overview), [/sdk/deployment/self-hosting](https://docs.waniwani.ai/sdk/deployment/self-hosting) |
| Wrap an existing MCP server, set env vars | [/sdk/configuration/wrap-server](https://docs.waniwani.ai/sdk/configuration/wrap-server), [/sdk/configuration/environment-variables](https://docs.waniwani.ai/sdk/configuration/environment-variables) |
| Track events and build a revenue funnel | [/sdk/tracking/overview](https://docs.waniwani.ai/sdk/tracking/overview), [events](https://docs.waniwani.ai/sdk/tracking/events), [identify](https://docs.waniwani.ai/sdk/tracking/identify), [sessions](https://docs.waniwani.ai/sdk/tracking/sessions) |
| Know where each event belongs in a flow | [/sdk/tracking/instrumentation](https://docs.waniwani.ai/sdk/tracking/instrumentation) |
| Check a typed event payload | [/sdk/reference/event-schema](https://docs.waniwani.ai/sdk/reference/event-schema) |
| Send events, or call any route the SDK uses, from a language without an SDK | [/http-api/overview](https://docs.waniwani.ai/http-api/overview) (keys, regions, request and response shapes, errors, a full events example) |
| Add knowledge-base search | [/sdk/knowledge-base/overview](https://docs.waniwani.ai/sdk/knowledge-base/overview) |
| Send an email from a tool or flow node | [/sdk/modules/email](https://docs.waniwani.ai/sdk/modules/email) |
| Embed the chat widget (`@waniwani/chat`) | [/sdk/chat/embed](https://docs.waniwani.ai/sdk/chat/embed) (script tag), [/sdk/chat/react](https://docs.waniwani.ai/sdk/chat/react) |
| Connect the chat to a cookie banner, see what it stores | [/sdk/chat/privacy](https://docs.waniwani.ai/sdk/chat/privacy) |
| Read the exact tool contract a flow compiles to | [/sdk/reference/flow-tool-contract](https://docs.waniwani.ai/sdk/reference/flow-tool-contract) |
| Tunnel a dev server for remote testing | [/sdk/guides/tunnel](https://docs.waniwani.ai/sdk/guides/tunnel) |
| Use the CLI | [/sdk/cli/overview](https://docs.waniwani.ai/sdk/cli/overview) |
| Upgrade the SDK, or fix a build that broke after a bump | [/sdk/changelog](https://docs.waniwani.ai/sdk/changelog) |

Dashboard and free API key: [app.waniwani.ai](https://app.waniwani.ai).

## The one thing to get right without fetching: the tier split

- **Open source, no API key.** `createFlow`, `StateGraph`, `START`, `END`, the `KvStore` interface,
  `MemoryKvStore`. Runs against any state backend you implement.
- **Free tier, one env var (`WANIWANI_API_KEY`).** Same SDK, plus hosted flow state, event tracking,
  funnel analytics, knowledge base, email, chat widget, and the dashboard playground.

Default to the OSS path. Reach for the free tier when the user asks for tracking, analytics, hosted
state, KB, or chat, and say plainly that it needs a key. The chat widget ships in its own package,
`@waniwani/chat`, and `@waniwani/sdk` does not depend on it.

Minimal shape, enough to orient yourself before you fetch the flow docs:

```typescript
import { createFlow, MemoryKvStore, START, END } from "@waniwani/sdk/mcp";
import { z } from "zod";

const onboardingFlow = createFlow({
  id: "onboarding",
  title: "User Onboarding",
  description: "Use when a new user wants to get started.",
  state: {
    email: z.string().describe("Work email"),
  },
})
  .addNode("ask_email", ({ interrupt }) =>
    interrupt({ email: { question: "What's your work email?" } })
  )
  .addEdge(START, "ask_email")
  .addEdge("ask_email", END)
  .compile({ store: new MemoryKvStore() });

await onboardingFlow.register(server);
```

Drop the `{ store }` argument once `WANIWANI_API_KEY` is set and flow state moves to app.waniwani.ai.
With neither a store nor a key, `.compile()` throws and tells you how to fix it. There is no silent
fallback.

## What the model sees of a flow's state

The public tool listing names a state field only when you wrap it in `prefillable(schema)` (SDK 1.2).
Mark the 2 to 4 fields a user often states in the first message (postcode, plan, age band, `locale`).
Never mark a personal identifier or a computed value: app directory reviewers read the listing.
Keep a price or a lookup id out of `state` completely. For the user's language, declare
`locale: prefillable(z.enum([...]))` and read `state.locale ?? "en"`. The rules are in Step 3 of
`scripts/create-flow.md`.

## Removed surfaces

Moved in 1.0.0: the chat widget left `@waniwani/sdk`. `@waniwani/sdk/chat` and
`@waniwani/sdk/chat/styles.css` no longer exist. Import `@waniwani/chat` and
`@waniwani/chat/styles.css`, which export the same names. `npx skills add Waniwani-AI/sdk -s migrate-waniwani-sdk-0.25-to-1.0`
applies the migration.

Changed in 0.24.0: a flow's tool listing no longer names state fields under `stateUpdates`, and
`flow.config._meta` no longer types or sends `_flowGraph` (read `flow.flowGraph`). In 0.24.0 to
0.24.2, `start` merges no `stateUpdates`, and `continue` and `reset` merge only fields the run has
asked. `npx skills add Waniwani-AI/sdk -s migrate-waniwani-sdk-0.23-to-0.24` applies the migration.

Changed in 0.25.0: the session's first question or widget lists every state field in `fields`,
and any call writes a declared field whose value fits its schema, including one no question asks.
Everything in `state` is exposed that way, so a lookup id or price the user must not choose stays out of
`state` (key it by `ctx.sessionId` in your own store). Wrap a consent or a must-see widget pick in
`neverPrefilled(schema)` so only an answer to its own question counts.
`npx skills add Waniwani-AI/sdk -s migrate-waniwani-sdk-0.24-to-0.25` applies the migration, from 0.24.x
or straight from 0.23.x.

Removed in 0.23.0: `withWaniwani`'s `captureTelemetry` option and the `CaptureTelemetryOptions` type.
Use `captureIntent` / `CaptureIntentOptions`. Wrapped tools now advertise one optional `intent`
string instead of a `telemetry` object. `npx skills add Waniwani-AI/sdk -s migrate-waniwani-sdk-0.22-to-0.23`
applies the migration.

Removed in 0.20.0. An import error for any of these means the code is on a pre-0.20 pattern:
`createTool`, `createResource`, `registerTools`, `toNextJsHandler`, `toExpressJsHandler`,
`createApiHandler`, `ChatCard`, every MCP-widget React hook except `useWaniwani` (`WidgetProvider`,
`useWidgetClient`, `useToolOutput`, and the rest), `InitializeNextJsInIframe`, `LoadingWidget`,
`DevModeProvider`, `detectPlatform`, `isMCPApps`, `isOpenAI`.

The `@waniwani/sdk/legacy`, `@waniwani/sdk/legacy/react`, `@waniwani/sdk/legacy/next-js`,
`@waniwani/sdk/legacy/express-js`, `@waniwani/sdk/chat/server`, `@waniwani/sdk/next-js`, and
`@waniwani/sdk/express-js` entry points no longer exist.

Use `createFlow` for multi-step tools, `server.registerTool` for single-shot ones, and
`WaniwaniChat` for chat. `npx skills add Waniwani-AI/sdk -s migrate-waniwani-sdk-0.19-to-0.20`
applies the whole migration.

`@waniwani/sdk/evals` was removed entirely. See the
[changelog](https://docs.waniwani.ai/sdk/changelog).

## Upgrading

From 1.0.0, `@waniwani/sdk` and `@waniwani/chat` follow semver, and only a major bump breaks the
public API. Up to 0.25, a minor bump could. Whenever you raise the version in a project across a major,
or from any 0.x version, whether by editing `package.json`, running `bun add @waniwani/sdk@latest`, or
chasing a build that started failing, do not treat it as a drop-in.

1. Read [the changelog](https://docs.waniwani.ai/sdk/changelog), starting at the **Breaking changes
   at a glance** table, then every `## <version>:` section above your old version and at or below
   your new one.
2. Apply each documented migration. They are written as mechanical codemods, so apply them rather
   than paraphrasing them.
3. Run `bun run typecheck && bun test`.

Every version hop also ships a self-contained migration skill you can invoke directly, named
`migrate-waniwani-sdk-<from>-to-<to>`. For the latest release:

```bash
npx skills add Waniwani-AI/sdk -s migrate-waniwani-sdk-0.25-to-1.0
```

An app built with `@waniwani/kit` moving from 1.x to 2.x uses its own skill:

```bash
npx skills add Waniwani-AI/sdk -s migrate-waniwani-kit-1-to-2
```

## Guided playbooks

| User wants to... | Playbook |
|---|---|
| Initialize a new MCP project with the kit | [scripts/initialize.md](scripts/initialize.md) |
| Create their first flow | [scripts/create-flow.md](scripts/create-flow.md) |
| Tunnel the dev server for remote testing | [scripts/tunnel.md](scripts/tunnel.md) |

When a playbook covers the user's task, follow it step by step instead of writing code directly. Each
one includes prerequisite checks, interactive design steps, and testing instructions.

Two sibling skills handle tracking work end to end:

```bash
npx skills add Waniwani-AI/sdk -s instrument-tracking   # add funnel events across existing flows
npx skills add Waniwani-AI/sdk -s audit-tracking        # read-only audit of an app's instrumentation
```

## Common mistakes

- **Starting a new app from a copy**: cloning `mcp-distribution-template`, a demo agent or another
  client's app starts on the old kit and SDK they pin. Scaffold with
  `npx @waniwani/kit@latest init <name>` ([scripts/initialize.md](scripts/initialize.md)), then check
  that the SDK line in `package.json` is `^1` or higher.
- **`createFlow().compile()` throws "no flow store configured"**: pass `{ store: new MemoryKvStore() }`
  for dev, set `WANIWANI_API_KEY` for the hosted store, or pass your own KV adapter.
- **Creating multiple clients**: create one `waniwani()` in `lib/waniwani.ts` and import it everywhere.
- **Wrong import paths**: flow primitives and KV come from `@waniwani/sdk/mcp`, `useWaniwani` from
  `@waniwani/sdk/mcp/react`, the chat widget from its own package, `@waniwani/chat`.
- **Forgetting `START` / `END` edges**: every flow needs `addEdge(START, firstNode)` and
  `addEdge(lastNode, END)`.
- **Adding a first node just to greet the user or state a GDPR notice**: an opening node is
  skipped once its fields are filled, by an earlier action or by an answer the user gave up
  front, so that message may never land. Use `intro` on the flow config instead
  ([/sdk/flows/intro](https://docs.waniwani.ai/sdk/flows/intro)).
- **Writing instructions into `createFlow({ description })`**: the description is the whole consent
  card a ChatGPT user approves. Numbered protocols, `Do NOT`, `You MUST call X first` and other
  attempts to steer the model get flagged as a **Suspicious Instruction** on that card. Describe what
  the flow does in a sentence or two; the engine puts the protocol on each response as `nextStep`
  ([/sdk/reference/flow-tool-contract](https://docs.waniwani.ai/sdk/reference/flow-tool-contract)).
- **Calling `interrupt` / `showWidget` directly**: they come from the handler context,
  `({ interrupt }) => interrupt(...)`.
- **Restyling the chat widget through its `ww:` utility classes**: they change between releases. Style
  the `ww-*` part classes and `--ww-*` tokens instead ([/sdk/chat/theming](https://docs.waniwani.ai/sdk/chat/theming)).
- **Answering from memory**: if you have not fetched the docs page for what you are writing, fetch it.

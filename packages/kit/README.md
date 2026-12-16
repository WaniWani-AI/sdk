# @waniwani/kit

**Build an MCP app as a folder.** You write tools, widgets and flows into
a directory, and one CLI turns that directory into a deployable MCP server. Your
repo holds none of the plumbing: server bootstrap, transport wiring, build
configuration.

Your side of this is the distribution MCP itself, meaning the tools, the
widgets, the funnel and the content. We own everything technical underneath it,
which covers the server, the transport, bundling, the deploy files, and keeping
up with framework upgrades.

```bash
oney/                          # what you write
├── waniwani.config.ts
├── tools/check-eligibility.ts
├── widgets/select-plan/{widget.ts,ui.tsx}
└── flows/split-payment.ts

waniwani build                 # → .waniwani/, an ordinary npm project
```

## The three packages

Three packages ship under the `@waniwani` scope. The pair people mix up is the
kit and the SDK, so start there.

| | what it is | you use it when |
|---|---|---|
| **`@waniwani/sdk`** | A **library**. Flows (typed state graphs that compile to one MCP tool), event tracking, knowledge base. You supply the `McpServer`, the transport and the build. | You already have an MCP server, or you want one you control down to the last line, and you want funnels, tracking or KB inside it. |
| **`@waniwani/kit`** | A **framework**. Folder convention, build CLI, shared server runtime. It owns the server, the transport, the bundler and the deploy files, so your repo can hold none of them. | You want to ship an MCP app and own no plumbing. |
| **`@waniwani/cli`** | The **platform CLI**, small enough to install anywhere. `login`, `logout`, `switch`, `connect`, and a `dev` that runs any server behind the agent's tunnel. | Your MCP server is built on something else, and you want to try it in the hosted playground. |

The kit depends on `@waniwani/cli`, and both install a `waniwani` binary that
answers the same commands. A kit app needs only the kit. See
[Linking to the platform](#linking-to-the-platform).

### Kit against SDK, in code

With the SDK, the server is a file you write and keep:

```ts
// src/server.ts, yours to maintain
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const server = new McpServer({ name: "oney", version: "1.0.0" });

server.registerTool(
  { name: "check-eligibility", title, description, inputSchema, annotations },
  async (input) => { /* … */ },
);
await flow.register(server);
await server.connect(new StreamableHTTPServerTransport(/* … */));
```

Around that file you also own a `tsconfig.json`, a bundler config for any widget
UI, a `Dockerfile` and the deploy config each host wants.

With the kit, you write the part that answers the question and nothing around
it:

```ts
// tools/check-eligibility.ts
export default defineTool({ title, description, input, output, hints, run });
```

The kit finds that file, derives its tool name, registers it, bundles any widget
that goes with it, and emits a deployable project. One copy of the plumbing
exists, it lives in this package, and fixing it costs one publish plus a
dependency bump per app.

The dependency arrow points one way. The kit depends on the SDK, and the SDK
knows nothing about the kit. Inside a kit app, `createFlow(...)` comes from the
SDK, while `defineApp`, `defineTool`, `defineWidget` and the server that
registers them come from the kit.

## Quickstart

```bash
npx @waniwani/kit@latest init oney
cd oney && npm run dev
```

`init` writes a folder that already answers: an app config, one tool, and the
widget that displays what the tool returned. It installs, and the dev
server is one command away. Running it inside an existing repo merges into that
repo's `package.json` and `.gitignore` instead of replacing them.

In a terminal it asks three questions, arrow keys and Enter:

```
┌  A new MCP app
│
◇  App name
│  oney
│
◆  What should it come with?
│  ● A tool and a widget (the hand-off between them, wired up)
│  ○ Just a tool
│  ↑/↓ to navigate • Enter: confirm
└
```

Every question has a flag that answers it ahead of time (`--name`, `--minimal`,
`--host vercel|container|none`), and a question whose answer is already in hand
is not asked. `--yes`
takes every default and asks nothing, which is also what happens where there is
no terminal to ask in: a pipe, or CI.

Where the app lands follows the argument. `init oney` creates `oney/`, `init .`
uses the current folder, and a bare `init` asks for a name and reads the answer
as both: a name of its own creates `./<name>/`, while the offered default, your
current folder's name, scaffolds in place.

The rest of this section is what those files hold, written out by hand.
[examples/oney](examples/oney) is the same app finished, if you would rather read
it than type it.

```bash
mkdir oney && cd oney
npm init -y
npm i @waniwani/kit @waniwani/sdk react react-dom zod
```

Set `"type": "module"` and the scripts:

```json
{
  "scripts": {
    "check": "waniwani check",
    "dev": "waniwani dev",
    "build": "waniwani build",
    "start": "waniwani start"
  }
}
```

**1. Name the app and tell the model how to behave.**

```ts
// waniwani.config.ts
import { defineApp } from "@waniwani/kit";

export default defineApp({
  name: "oney",
  title: "Oney: split your payment",
  overview: `You help shoppers split a purchase into instalments with Oney.

RULES:
- Never quote a monthly amount yourself. Call check-eligibility and let it do the arithmetic.
- Never list the plans in text. Show the select-plan widget and let it render them.`,
});
```

`overview` reaches the host LLM once, in the `initialize` handshake. It says what
the app is and which tool to reach for when. How a single tool behaves goes in
that tool's own `description`, which travels with every `tools/list`.

**2. Write a tool.** The filename becomes the tool name.

```ts
// tools/check-eligibility.ts
import { defineTool } from "@waniwani/kit";
import { z } from "zod";
import { buildPlans } from "../lib/plans.js";

export default defineTool({
  title: "Check instalment eligibility",
  description:
    "Work out which instalment plans a basket qualifies for. Call this before showing any plans, and before quoting any figure.",
  input: {
    amount: z.number().positive().describe("Basket total in euros, e.g. 249.90"),
    country: z.enum(["FR", "ES", "PT"]).default("FR"),
  },
  output: {
    eligible: z.boolean(),
    plans: z.array(z.object({ id: z.string(), monthly: z.number(), fee: z.number() })),
  },
  hints: { readOnly: true },
  run: ({ amount, country }) =>
    amount < 50
      ? { eligible: false, plans: [] }
      : { eligible: true, plans: buildPlans(amount, country) },
});
```

`input` and `output` are Zod shapes, written as plain objects rather than
`z.object({ … })`. `hints` becomes MCP annotations, with the runtime filling in
the `title` that Claude's Connectors Directory requires.

`run` takes a second argument, `{ meta }`: the `_meta` the host sent with the
call. A tool that has to know who is asking reads it there, for example the
visitor id a chat embed puts in `waniwani/visitorId`. Hosts send different keys,
and `meta` is an empty object when the host sent none.

```ts
run: async ({ question }, { meta }) => answerFor(question, meta["waniwani/visitorId"]),
```

**3. Write a widget.** The folder name becomes the tool name, and the widget
takes two files.

```ts
// widgets/select-plan/widget.ts
import { defineWidget } from "@waniwani/kit";
import { z } from "zod";

const plan = z.object({
  id: z.string(),
  label: z.string().describe("Short label, e.g. '3×'."),
  monthly: z.number(),
  fee: z.number(),
});

export default defineWidget({
  title: "Choose an instalment plan",
  description:
    "Show the instalment plan picker. Call this once check-eligibility has returned plans, passing them straight through. The widget renders every figure itself: do NOT list the plans in text.",
  data: {
    amount: z.number(),
    plans: z.array(plan).describe("Plans returned by check-eligibility, unmodified."),
  },
  llmText: (data) =>
    `The picker is on screen with ${data.plans.length} plans. Wait for the user to pick one.`,
});
```

```tsx
// widgets/select-plan/ui.tsx
import { useSendFollowUpMessage, useWidget } from "@waniwani/kit/web";
import widget from "./widget.js";

export default function SelectPlan() {
  const { data } = useWidget(widget);
  const sendFollowUp = useSendFollowUpMessage();
  if (!data) return <div className="font-sans text-ink-muted">Loading your plans…</div>;

  return (
    <div className="font-sans text-ink">
      {data.plans.map((plan) => (
        <button
          key={plan.id}
          type="button"
          onClick={() => sendFollowUp(`I'll take the ${plan.label} plan.`)}
        >
          {plan.label}: €{plan.monthly}/month
        </button>
      ))}
    </div>
  );
}
```

**4. Run it.**

```bash
npm run dev
```

`dev` watches the folder, mirrors changes into `.waniwani/`, and leaves nodemon
and Vite HMR to do the rest. An edit to `tools/check-eligibility.ts` reaches the
MCP endpoint in about a second. Point a client at `/mcp`, or run
[scripts/probe.ts](scripts/probe.ts) against it to exercise the server without
a chat client.

## The folder convention

```
oney/
├── waniwani.config.ts          defineApp({ name, title, overview })
├── tools/
│   └── check-eligibility.ts    export default defineTool({ ..., run })
├── widgets/
│   └── select-plan/
│       ├── widget.ts           export default defineWidget({ ..., data })
│       └── ui.tsx              export default function Component()
├── flows/
│   └── split-payment.ts        export default createFlow(...).compile()   ← SDK
├── api/
│   └── cal/slots.ts            export default defineEndpoint({ ..., handler })
├── well-known/
│   └── openai-apps-challenge.ts   ditto, served at the root of the domain
└── lib/                        anything else is just modules
```

Names come from the filesystem, verbatim. `tools/check-eligibility.ts` registers
as `check-eligibility`, and `widgets/select-plan/` registers as `select-plan`.
Nothing has to be listed in a registry, so no widget can sit defined and
unwired.

| folder | becomes | notes |
|---|---|---|
| `tools/<name>.ts` | one MCP tool | `.ts`, `.tsx` and `.mts` are picked up |
| `widgets/<name>/` | one MCP tool plus a `ui://` resource | needs `widget.ts` and `ui.tsx` |
| `flows/<name>.ts` | one MCP tool, registered from the SDK unchanged | whatever `.compile()` returns |
| `api/<path>.ts` | one HTTP endpoint at `/api/<path>` | for the browser, invisible to the model |
| `well-known/<path>.ts` | the same endpoint at `/.well-known/<path>` | for whoever asked the app to prove itself; the folder loses its dot |
| anything else | plain modules | the CLI leaves it alone |

The app folder imports `@waniwani/kit`, plus `@waniwani/sdk` when it uses flows,
and nothing else. The server, the transports and the build configuration all
stay outside it.

### Why a widget is two files

`widget.ts` gets imported by the server and by the browser bundle, so it stays
free of React and CSS. It carries one `data` schema, which serves as the tool's
input schema, its structured output, and the type the component receives:

```ts
// widgets/select-plan/widget.ts
export default defineWidget({
  title: "Choose an instalment plan",
  description: "Show the instalment plan picker. …",
  data: { amount: z.number(), plans: z.array(plan) },
  llmText: (data) => `… ${data.plans.length} plans …`,
});
```

```tsx
// widgets/select-plan/ui.tsx
const { data } = useWidget(widget); // typed off `data`, no generated helpers
```

The usual approach puts `generateHelpers<AppType>()` in a shared file typed
against the server, which makes a widget's type depend on the server's shape.
Here the widget owns its own contract, so the two cannot drift.

`data` arrives as soon as the host has the tool input, which on most hosts
happens before the server responds, so render optimistically and reach for
`isReady` when you need the final value.

### Flows come from the SDK

A flow is an SDK primitive used unchanged. `createFlow(...).compile()` returns
something the runtime registers directly, with no wrapper and no adapter, so
everything the SDK documents about flows applies here as written.

```ts
// flows/split-payment.ts
import { createFlow, END, MemoryKvStore, START } from "@waniwani/sdk/mcp";

export default createFlow({ id: "split_payment", title, description, state })
  .addNode({
    id: "ask_amount",
    run: ({ interrupt }) => interrupt({ amount: { question: "How much is the basket?" } }),
  })
  .addNode({
    id: "show_plans",
    run: ({ state, showWidget }) =>
      showWidget({ tool: "select-plan", field: "selectedPlanId", data: { /* … */ } }),
  })
  .addEdge(START, "ask_amount")
  .addEdge("ask_amount", "show_plans")
  .addEdge("show_plans", END)
  .compile({ store: new MemoryKvStore() });
```

`showWidget({ tool: "select-plan" })` names a widget by its folder name, and the
build check verifies that the folder exists.

### Which SDK version an app gets

`@waniwani/sdk` is a peer rather than a pin. The app's own `package.json` names
the version, and this package states only the floor underneath it, so an app
that upgrades keeps that choice through every build. Nothing here rewrites the
range.

`waniwani init` writes the newest published SDK of the major the starter
template is tested against, capped with a caret: `^1.0.2` while npm serves
1.0.2. The kit's `package.json` names that major in `scaffoldDependencies`,
apart from the peer floor, so an app on an older SDK can still take a kit
release. When npm is unreachable, `init` writes that range as it is. Set
`WANIWANI_OFFLINE=1` to skip the lookup entirely.

Under 0.x a caret stops at the next minor: `^0.25.0` picks up 0.25.4 on the
next install and never crosses to 0.26 on its own. When a newer 0.x minor is
published, `waniwani check` says so and names the one-line edit; taking it is
the app's call, since under 0.x a minor is a breaking change. From 1.x, a caret
takes every minor and stops at the next major.

### The api/ folder is for the browser

A widget runs in an iframe on another origin, and it can call its own server
without going through the model at all. Booking a slot, loading a calendar,
receiving a webhook: `api/` is where those live. The path comes from the file's
position, the folder name included, so there is nothing to keep in step with the
`fetch()` on the other side:

```
api/cal/slots.ts          →  /api/cal/slots
api/webhooks/stripe.ts    →  /api/webhooks/stripe
api/cal/index.ts          →  /api/cal
```

```ts
// api/cal/slots.ts
import { defineEndpoint } from "@waniwani/kit";
import { fetchCalSlots } from "../../lib/cal.js";

export default defineEndpoint({
  method: "post",
  handler: async (req, res) => {
    const { timeZone } = req.body;
    res.json({ slots: await fetchCalSlots(regionFor(timeZone)) });
  },
});
```

The widget reaches it at the origin the host hands the view, which is the dev
port locally and the deployed origin inside ChatGPT or Claude:

```tsx
import { useServerUrl } from "@waniwani/kit/web";

const serverUrl = useServerUrl();
const response = await fetch(`${serverUrl}/api/cal/slots`, { method: "POST", body });
```

Four things arrive with every endpoint, so no app writes them:

| | what the runtime does |
|---|---|
| **CORS** | on by default, preflight included, advertising the methods `method` declares and no others |
| **JSON body** | `express.json()`, because the framework installs no parser of its own and `req.body` would be `undefined` |
| **method guard** | anything outside `method` gets a 405 and an `Allow` header, instead of reaching a handler written for a POST |
| **errors** | a handler that throws answers JSON with the message, logged as `[waniwani] endpoint "/api/..." failed`, so a `fetch()` waiting on JSON never receives an HTML error page |

`cors: false` and `json: false` opt out of the first two. Leaving `method` off
accepts every method.

**Reach for a tool instead when the model is the caller.** An endpoint appears in
no `tools/list`, costs no turn and no tokens, and the model cannot see that it
happened. That is what suits a calendar the widget paints for itself, and what
rules it out for anything the model has to reason about or quote back.

Endpoints share the process with `/mcp`, so `lib/` is one set of modules for
both, and the build check prints what it mounted:

```
✓ Build check passed — 1 widget, 1 flow, 3 endpoints
  widget     show-book-call
  flow       demo-qualification
  api        /api/cal/book
  api        /api/cal/slots
  well-known /.well-known/openai-apps-challenge
```

### The well-known/ folder is for the root of the domain

Some paths are not the app's to name. `/.well-known/openai-apps-challenge`
proves to OpenAI that a deployment is yours; `security.txt` and
`apple-app-site-association` answer to standards of their own. Whoever reads
them looks at the root of the domain or nowhere, so `/api/` is not an option and
neither is a config key.

`well-known/` is `api/` with a different prefix. Same `defineEndpoint`, same
CORS, method guard and error envelope, same rule that the path comes from the
file's position:

```
well-known/openai-apps-challenge.ts   →  /.well-known/openai-apps-challenge
well-known/security.txt.ts            →  /.well-known/security.txt
```

The folder on disk has no dot. npm strips a `.`-prefixed directory out of a
published tarball and the generator treats dotfiles as tooling rather than
source, so a literal `.well-known/` would never reach the build — the same
reason the starter template ships a `gitignore` that `init` renames on the way
out. The dot goes back on when the URL is built.

A handler runs per request, which is what a value that differs per environment
needs:

```ts
// well-known/openai-apps-challenge.ts
import { defineEndpoint } from "@waniwani/kit";

export default defineEndpoint({
  method: "get",
  handler: (_req, res) => {
    const token = process.env.OPENAI_APPS_CHALLENGE_TOKEN;
    if (!token) return void res.status(404).json({ error: "not configured" });
    res.type("text/plain").send(token);
  },
});
```

Two names are refused: `oauth-authorization-server` and
`oauth-protected-resource`. The framework serves those itself once an app
configures OAuth, and an app's endpoints mount ahead of the framework's — so a
file at either one would answer a client's discovery request with a body it
cannot use, which reads worse than a 404. `waniwani check` says so by name.

On Vercel this needs no routing of its own. The reservation that forces a route
for `/api/*` does not exist under `.well-known`, and the build writes no static
file there, so the request misses the filesystem phase and the catch-all already
in the tree carries it to the server.

### Every app serves a /docs page

`GET /docs` on the deployed server answers an HTML page that documents the MCP
server for a person reading it. That is the URL to give anyone who asks for an
app's API or MCP documentation, such as an integration form or a store
submission:

```
https://<your-mcp-host>/docs
```

The page is rendered by the runtime from the same definitions `registerApp`
hands the framework, so it cannot drift from what `tools/list` returns. It
shows:

- the app's `title`, `name` and version, and its `overview`
- the URL to connect an MCP client to, built from the request's host
  (`x-forwarded-host` and `x-forwarded-proto` first, the way the server builds
  its own URLs), with where to paste it in Claude
- whether a client has to sign in: none, because the kit serves `/mcp` without
  OAuth
- a short "How it works" list: add the URL, ask in plain language, and read
  the answer in the conversation, with a line on widgets and flows when the
  app has any
- every tool, widget and flow the deployment registers, with its title, name,
  description and the hints it carries (read-only, destructive, idempotent,
  open world)
- for tools and widgets, a table of input parameters: name, type, whether it
  is required, description and default, with nested object fields listed as
  `plans[].id`. Flows get no table, because their input is the flow protocol
  (`action`, `sessionId`, a `stateUpdates` field per piece of state) that the
  assistant fills in and a reader has no use for

Under a surface, the page lists that surface's tools, widgets and flows and
shows that surface's `overview`, the same narrowing `tools/list` gets. The
kit's own `search` tool is registered by the kit rather than by the app, and the
page does not list it.

The page is one self-contained response: inline CSS, no script, no external
request, light and dark from the reader's system setting. Every value on it is
escaped, and its `Content-Security-Policy` allows no script at all. It answers
`GET` and `HEAD` at exactly `/docs`; no app endpoint can take the path, because
endpoints live under `/api/` and `/.well-known/`. On Vercel it reaches the
server through the catch-all route with no routing of its own.

It is served without authentication, so anyone with the URL reads the tool
list and the overview. An app whose server is private turns it off:

```ts
// waniwani.config.ts
export default defineApp({
  name: "oney",
  docs: false,
});
```

### A favicon on the server's origin

An MCP directory shows the icon it finds at the server's origin, and a
submission audit flags an origin that has none. `favicon` takes the app's icon
as SVG markup:

```ts
// waniwani.config.ts
export default defineApp({
  name: "oney",
  favicon: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">…</svg>`,
});
```

`GET /favicon.svg` answers it as `image/svg+xml`, and `GET /favicon.ico`
redirects there. Without the option both paths answer 404. Markup that is not
an SVG document is not served, and the server logs why.

### Every app answers a health check

`GET /health` answers `200 {"status":"ok"}`, for a load balancer or a container
orchestrator that probes a path over HTTP. It says the process accepts requests
and checks nothing behind it. There is nothing to configure.

### Styling is Tailwind, and only Tailwind

A widget styles itself with utility classes in its `ui.tsx`. There is no
`styles.css` at any level of an app folder, and nothing imports one:

```tsx
<span className="text-xs font-bold tracking-wide text-ink-muted dark:text-slate-400">
```

`text-ink-muted` is not a Tailwind default. It comes from the project's
`src/index.css`, which is the Tailwind entry and the design system in one file:

```css
@import "tailwindcss";

/* The host hands the colour scheme to the view rather than to the browser, so
   `dark:` hangs off a class instead of `prefers-color-scheme`. */
@custom-variant dark (&:where(.dark, .dark *));

@theme {
  --font-sans: "Inter", system-ui, sans-serif;
  --color-ink: #0a1334;
  --color-ink-muted: #5a628a;
  --color-surface: #ffffff;
}
```

Every entry under `@theme` becomes a utility, so `--color-ink` gives you
`text-ink` and `bg-ink`. Rebranding every app is a matter of editing those four
values in `templates/project/src/index.css`. The generator writes one import
of that file into each `src/views/<widget>.tsx` entry, and since each view is its
own bundle, Tailwind emits only the utilities that view's source actually uses.

Two details the kit handles so an app author does not have to:

- **The `dark` class.** A view is mounted alone in its own iframe, so there is no
  shared ancestor to hang the variant off. Each widget puts the class on its own
  root, driven by the theme the host reports:

  ```tsx
  const { theme } = useLayout();
  return <div className={theme === "dark" ? "dark" : ""}>…</div>;
  ```

- **The stylesheet's origins.** `src/index.css` pulls Inter from Google Fonts,
  and a host that enforces the widget CSP drops undeclared requests without
  erroring, so the font falls back and the widget looks subtly wrong. Codegen
  reads the origins off the stylesheet and the runtime merges them into every
  widget's `resourceDomains`, alongside whatever the widget declares itself.
  `fonts.googleapis.com` brings `fonts.gstatic.com` with it, since the second is
  only reachable by following the first.

Dropping app-level CSS is what makes this hold together. Tailwind v4 rejects
`@apply` in any file that has not imported Tailwind itself:

```
Cannot apply unknown utility class `text-ink`. Are you using CSS modules or
similar and missing `@reference`?
```

Fixing that from an app folder means writing a `@reference` at a path into the
generated tree, which does not exist in the author's own repo. One place for a
class name beats two, so the build check names a stray `styles.css` rather than
letting it sit there doing nothing:

```
  widgets/select-plan/styles.css
  └ app CSS is not bundled — nothing imports this file
    style with Tailwind utility classes in ui.tsx; the project's src/index.css
    carries the @theme tokens and the `dark` variant
```

## Commands

```bash
waniwani init [dir] # scaffold an app folder, install, ready to dev
waniwani check      # validate the folder
waniwani dev        # generate + dev server + regenerate on change
waniwani build      # generate + production build
waniwani start      # run the production build
waniwani eject [--out dir]   # hand the plumbing over and step out

waniwani login      # log in to app.waniwani.ai (optional, see below)
waniwani logout     # forget the session
waniwani switch [org]        # pick the organization the CLI acts in
waniwani connect    # link the folder to an agent, in waniwani.json
```

`dev` and `start` serve on the platform link's port, then `PORT` (from the shell
or the app's `.env`), then the first free port from 3000.

`init` writes files and stops there. Every other command runs the same four
stages before doing its own work.

```mermaid
flowchart LR
    subgraph app["oney/ (what you own)"]
        cfg["waniwani.config.ts"]
        tools["tools/*.ts"]
        widgets["widgets/&lt;name&gt;/<br/>widget.ts + ui.tsx"]
        flows["flows/*.ts"]
        api["api/**/*.ts"]
        wk["well-known/**/*.ts"]
    end

    subgraph tpl["templates/project/ (in this package)"]
        raw["vite.config.ts · package.json · tsconfig.json<br/>src/index.css (Tailwind)<br/>Dockerfile · vercel.json"]
    end

    subgraph cli["@waniwani/kit (what we own)"]
        scan["scan<br/><i>convention → manifest</i>"]
        check["check<br/><i>fail at build time</i>"]
        gen["codegen<br/><i>emit a real project</i>"]
        runtime["src/server.ts<br/><i>registerApp()</i>"]
    end

    subgraph out[".waniwani/ (build output, disposable)"]
        server["src/server.ts · src/waniwani.ts"]
        views["src/views/*.tsx"]
        appsrc["src/app/ (your source, copied)"]
        deployfiles["Dockerfile · vercel.json"]
    end

    app --> scan --> check --> gen --> out
    runtime -.imported by.-> server
    raw -.copied byte for byte.-> deployfiles
    out --> deploy["dev · build · start"]
    app -.waniwani eject.-> ejected["a plain repo<br/><i>no CLI, no @waniwani/kit</i>"]
```

1. **scan** walks the folder and turns convention into a manifest.
2. **check** validates structure from the filesystem, then imports every
   server-safe module for real.
3. **codegen** copies the project files this package ships, generates
   registration and widget entries from the manifest, and copies your source
   under `src/app/`.
4. **run** compiles, bundles and serves the result: `dev` with hot reload,
   `build` with a Vercel Build Output tree, `start` from the build.

`.waniwani/` is disposable and safe to delete.

### Linking to the platform

None of the commands above needs an account. The platform commands add the
hosted side: the playground on app.waniwani.ai, a public URL for the local
server, and agents that Waniwani hosts for you. They come from
[`@waniwani/cli`](../cli/README.md), which the kit depends on, so they are
already installed.

```bash
waniwani login      # browser OAuth (PKCE); asks US or EU on first run
waniwani connect    # pick an org, pick or create an agent, write waniwani.json
waniwani dev        # same dev server, now behind the agent's tunnel
```

`connect` writes the link next to `waniwani.config.ts`:

```json
{
  "$schema": "https://docs.waniwani.ai/waniwani.json",
  "orgId": "org_…",
  "projectId": "proj_…"
}
```

It holds IDs and nothing secret, so commit it and a teammate who clones the repo
gets the same link. Once it is there, `dev` does three more things. It opens the
agent's Cloudflare tunnel (a stable `<slug>.waniwani.dev` hostname) on the dev
server's port, registers a dev session that routes your playground chats to
the tunnel for as long as it lives, and opens the playground in the browser.
Ctrl-C ends the session, and the playground goes back to the deployed agent.

| flag | effect |
|---|---|
| `--no-connect` | run `dev` unlinked even though `waniwani.json` names an agent |
| `--connect` | link a folder that has no `waniwani.json` yet, running `connect` first |
| `--port <n>` | serve on this port; without it `dev` takes the first free one from `devPort` in `waniwani.json`, or 3000 |
| `--region us\|eu` | pick the instance without the first-run question |

`WANIWANI_API_URL` exported in your shell overrides the instance for one run.
A repo can pin the US or the EU instance, with `apiUrl` in `waniwani.json` or
`WANIWANI_API_URL` in the app's `.env`. Any other host from a repo file is
ignored with a warning: a cloned repo should not choose where you log in or
where your local server is exposed.

The session lives in `~/.config/waniwani/settings.json` (or under
`XDG_CONFIG_HOME`), one login for every repo on the machine. A
`.waniwani/settings.json` that an older `@waniwani/cli` left in a repo is
ignored, because a cloned repo could carry someone else's session in one: run
`waniwani login` once, then delete the old file. The tunnel, `cloudflared`, and a
`dev` for servers that are not kit apps are covered in the
[`@waniwani/cli` README](../cli/README.md).

### Deploying is a git push

`waniwani init` asks where the app deploys, because the answer decides the one
config file the repo carries:

```
◆  Where will this deploy?
│  ● Vercel (git push, or `vercel deploy --prebuilt`)
│  ○ Docker
│  ○ I don't know yet
│  ↑/↓ to navigate • Enter: confirm
└
```

Only Vercel leaves anything behind, and it is four lines:

```json
// vercel.json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "framework": null
}
```

`framework: null` selects the `Other` preset. That one key is the only thing a
repo cannot say any other way: the preset is a project setting Vercel resolves
*before* the build command runs, so a project whose dashboard says `Next.js` or
`Express` fails on the preset and never reaches the build. `Other` is what runs
the `build` script and adopts what the build produced.

```
Error: No Next.js version detected.
```

Nothing else belongs in that file. `waniwani build` writes a Build Output tree
inside `.waniwani/` — the bundled function, the static assets, the routing config
— and the build's last step moves it to `.vercel/output` at the app root, the one
path where Vercel adopts one. A `buildCommand` would restate the `build` script
that already runs, and a `routes` table would duplicate routing the build writes.
Both go stale against a kit that moved on; `framework: null` is a fact about the
project, so it never changes.

```bash
git push                          # a git-connected project builds and serves it
vercel deploy --prebuilt          # or upload the tree a local build produced
```

A prebuilt deploy skips the preset question entirely, since it uploads the tree
and asks Vercel to build nothing.

For a container, the build writes a `Dockerfile` in `.waniwani/`:

```bash
waniwani build
docker build -t oney .waniwani
docker run -p 3000:3000 --env-file .env oney      # MCP at /mcp, health check at /health
```

The image installs the versions your `bun.lock` or `package-lock.json` names, so
commit that file. A lockfile that no longer matches `package.json` fails the
image build. Without one of those two files next to `package.json`, the image
installs the newest versions in range. The same goes for an app that uses
`workspaces`, `patchedDependencies`, or a `workspace:`, `file:` or `link:`
dependency.

Behind a gateway or a load balancer, forward `X-Forwarded-Host` and
`X-Forwarded-Proto`, plus `X-Forwarded-Prefix` when the app is served under a
path. The widgets load their bundles from the URL those headers describe.

On Vercel, the kit decides one thing on the app's behalf, in that tree's own
routing table:

```json
{ "src": "/api(/.*)?", "dest": "/mcp" }
```

Vercel reserves a root `api/` directory. It compiles every file under one into a
serverless function of its own, and an endpoint module is not a Vercel handler —
`defineEndpoint({ ... })` is an object. The reservation cannot be waived, since
the file list is read before the build command runs:

```
Error: File not found: /vercel/path0/api/cal/book.ts
```

So the route goes in ahead of the tree's `filesystem` handler, which is the
phase those functions sit in. `/api/*` reaches the server the kit built, and the
ones Vercel made are never routed to. They still cost build time, two dead
functions per app.

An app carrying a `vercel.json` from an earlier kit has to lose everything in it
but `framework`. Its build command stages the tree by hand, from a path the build
no longer writes to, so it deletes what the build just placed. `waniwani check`
names the keys that fight the build.

Environment variables live on the platform for both, since `.env` is read from
disk and a hosted build has no such file. A project that sets its variables for
production alone gets previews with none, which for an app whose flow reads
`WANIWANI_API_KEY` at import time means a function that fails to boot.

### Secrets live in the app's .env

`.env` and `.env.local` sit next to `waniwani.config.ts`, and every command reads
them before it runs anything. A variable already exported in the shell or set by
CI wins over both files, and a hosted deploy sets its variables on the platform
and reads no file at all.

Loading them this early is what lets a module build its client at import time:

```ts
// lib/waniwani.ts
export const wani = waniwani({ apiKey: process.env.WANIWANI_API_KEY });
```

The generated project runs from `.waniwani/`, one level below the file, and a
module's imports are evaluated before any line of the module that pulled it in,
so neither `dotenv/config` nor a load inside generated code arrives in time.
`waniwani check` reads the same files for the same reason: it imports every
server-safe module for real, and a flow whose store comes from
`WANIWANI_API_KEY` would otherwise fail its own build check over a variable
sitting in the file next to it.

### One build, several surfaces

A store that reviews every tool it lists and a website that wants all of them
are two deployments of the same app, not two apps. `surfaces` names the subsets,
and each deployment picks one with `WANIWANI_SURFACE`:

```ts
// waniwani.config.ts
export default defineApp({
  name: "mal-bazaar",
  overview: FULL_OVERVIEW,
  surfaces: {
    chatgpt: {
      flows: ["motor_quote"],
      tools: ["request_callback"],
      widgets: ["show_products", "show_proposal_summary"],
      overview: MOTOR_ONLY_OVERVIEW,
    },
  },
});
```

Every list is an allowlist, and a list left out means none of that kind. The
ids are the ones the runtime registers under: a flow's `createFlow({ id })`, a
tool's filename, a widget's folder name. `overview` replaces the app's while
the surface is active, because an overview that names a tool the surface does
not carry sends the model after something it cannot call.

The variable is read when the server starts, from the same build:

| `WANIWANI_SURFACE` | serves |
|---|---|
| unset, or empty | the whole folder, with the app's `overview` — every app that never heard of surfaces, and every `.env` copied from an example that lists the variable blank |
| `chatgpt` | the listed ids, with that surface's `overview` |
| anything else | nothing: the server refuses to start |

The refusal is deliberate. The variable is set on exactly the deployments that
must expose less, so the failure worth preventing is a typo that makes such a
deployment serve everything. `waniwani check` reads the app's `.env` and reports
the same mistake before a deploy, along with any id in a surface that matches
no file.

Endpoints under `api/` and `well-known/` are served on every surface; the model
never sees them. The `/docs` page follows the surface. The kit's own
`search` tool is registered before the app's and is not part of a surface:
`search: { enabled: false }` is what turns it off.

### What the build check catches

Errors that would otherwise surface as a 500 at request time, or as a widget
that silently never renders:

```
✗ Build check failed

  widgets/broken
  └ missing widget.ts
    every widget folder needs a widget.ts with `export default defineWidget({ ... })`

  flows/split-payment.ts
  └ showWidget references the widget "select-plans", which does not exist
    known widgets: broken, select-plan

  waniwani.config.ts
  └ surfaces.lite.flows names "split-payment", which does not exist
    known flows: split_payment
```

Structure comes from the filesystem. The rest comes from importing every
server-safe module, so a flow that fails to compile fails the build, as does a
missing default export, a tool with no description, or a runtime configuration
mistake:

```
  flows/no-store.ts
  └ failed to load
    [waniwani] createFlow "no_store": no flow store configured. …
```

## What a request does

```mermaid
sequenceDiagram
    participant Host as ChatGPT / Claude
    participant Server as registerApp() (the shared runtime)
    participant App as your code

    Host->>Server: tools/call select-plan
    Server->>Server: validate against the widget's `data` schema
    Server->>App: load(input), optional
    App-->>Server: data
    Server->>Server: structuredContent + llmText + annotations
    Server-->>Host: result + ui:// resource
    Host->>Server: resources/read ui://widgets/.../select-plan.html
    Server-->>Host: HTML pointing at the built bundle
```

Every arrow that leaves `App` out is runtime code. Error envelopes, annotation
defaults (including the `title` Claude's Connectors Directory requires), the
"do not narrate the widget" instruction, the CSP block and tracking via
`withWaniwani` all sit in one place, for every app.

One consequence worth knowing while you write a tool: a `run` that throws
returns an error envelope telling the host to offer a retry rather than invent a
result, so exceptions are safe to let propagate.

## Eject

`waniwani eject` writes the plumbing into the repo itself and leaves. What comes
out is the same tree a build was producing all along, with your source moved
under `src/app/`:

```
oney/
├── src/app/{tools,widgets,flows,lib}/        your code, moved
├── src/_runtime/                             the runtime, vendored as source
├── src/{server,waniwani}.ts                  entry and registration
├── src/views/<widget>.tsx                    view entries
├── vite.config.ts  vercel.json              bundling and deploy
├── Dockerfile  .dockerignore                 container deploy
└── tsconfig.json  package.json
```

Every `@waniwani/kit` import gets rewritten to `./_runtime/…`, and the
dependency drops out of `package.json`. From then on the repo is a plain Vite
and MCP SDK project, with its own `dev`, `build` and `start` scripts and no
Waniwani CLI in the loop.

Ejecting in place moves the files instead of copying them, so the originals go
once the copy is on disk and the repo is never left holding two versions of a
file that can drift. `eject --out <dir>` leaves the source repo untouched.
Either way the CLI prints what moved. Eject refuses to overwrite existing
plumbing unless you pass `--force`, and it runs one way, with nothing to turn an
ejected repo back.

Your source has to move under `src/` for the compiled server to land at
`dist/server.js`, where every start command and the Vercel bundle look for it.
`tsc` derives `rootDir` from the widest common ancestor of the files it
compiles, so source sitting beside `src/` rather than inside it pushes every
emitted path down a level.

### The trade eject makes

What an ejected repo gives up is the generator, and with it:

- **the build check**, so `showWidget("typo")` becomes a runtime failure again
- **name-from-filesystem**, so adding a widget means editing `src/waniwani.ts`
  and adding an entry under `src/views/`
- **runtime fixes**, since `src/_runtime/` is a fork from the moment it lands

## Status

`@waniwani/kit@0.0.1`, unpublished. What bites an app author today:

- **`waniwani init` scaffolds one shape of app**, a tool with the widget that
  displays it. A flow is not among the files it writes.
- **Deploying is manual.** A build leaves a tree `vercel deploy --prebuilt`
  uploads as it is, and a git push builds it on the platform, but no command
  wraps either.
- **`init` asks where an app deploys, and nothing else does.** A transfer, or an
  app that answered `I don't know yet`, writes its own `vercel.json`.
- **`useWidget` does not track yet.** Emitting `widget_render` and click events
  through `useWaniwani` automatically is the next step.

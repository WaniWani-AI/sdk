# Initialize MCP Distribution

Step-by-step playbook for initializing a new MCP distribution project with `@waniwani/kit`. Gathers context about the user's business, brand, and use case, then scaffolds a production-ready conversational flow with widgets.

## Step 1: Gather Context (Interactive)

Ask the following questions **one at a time**. After each answer, move to the next question immediately.

### 1a. Website

> *"What's your website URL? I'll pull your branding (colors, logo, tone) from there so the widgets match your brand."*

**As soon as the user provides a URL**, launch a **background agent** to:
- Visit the website and take screenshots
- Extract: primary/accent colors, logo URL, fonts, brand tone (formal/casual/playful), tagline
- Look at navigation structure for product/service categories
- Check for existing pricing pages, quote forms, or booking flows
- Note any relevant API endpoints or integrations visible in the page source

Do NOT wait for this agent to finish. Move to the next question immediately.

### 1b. Use Case

> *"What do you want to build? Here are some common patterns:*
>
> - **Quote / pricing flow** -- Collect requirements, calculate a price, present options (e.g. insurance quotes, SaaS pricing)
> - **Booking / scheduling** -- Walk through availability, preferences, then confirm a booking (e.g. lessons, appointments, demos)
> - **Lead qualification** -- Ask qualifying questions, then route or capture the lead (e.g. demo requests, contact forms)
> - **Product comparison** -- Help users compare options and pick the right one (e.g. plans, products, services)
> - **Onboarding wizard** -- Guide new users through setup steps (e.g. account config, preference selection)
> - **Support triage** -- Diagnose an issue and route to the right resource or team
>
> *Or describe your own -- what's the journey you want your users to go through?"*

Based on their answer, identify:
- **What data needs to be collected** (these become flow state fields)
- **What steps the user goes through** (these become flow nodes)
- **Are there any decision points** (these become conditional edges)
- **What should the user see** (these become widgets)
- **What's the end goal** (booking confirmation, quote display, lead capture, etc.)

### 1c. Data Source

Ask this only if the use case involves pricing, product data, or external information:

> *"Do you have an API for [pricing/products/availability/etc.] we can integrate, or should I mock realistic data for now so you can swap in the real API later?"*

If they have an API:
- Ask for the base URL and any docs/examples
- Ask if authentication is needed (API key, OAuth, etc.)

If mocking:
- Confirm you'll create realistic mock data based on their website and use case
- Structure the mock so it's easy to replace with a real API call later

### 1d. Customer Profile (if relevant)

If the use case involves personalization or qualification, ask:

> *"Who are your typical customers? (e.g. individuals, small businesses, enterprises) What are the key factors that determine what they need?"*

This helps design smart branching in the flow.

## Step 2: Design the Flow (Present to User)

Before writing any code, present a summary of what you'll build:

```
Here's what I'll create:

Project: {project-name}
Brand: {colors, tone from website}

Flow: "{Flow Title}"
  Steps:
    1. Welcome -- greet user, understand their need
    2. {step} -- collect {fields}
    3. {step} -- collect/validate {fields}
    4. {widget step} -- show {widget description}
    5. {final step} -- show {confirmation/result}

Widgets:
  - {widget-name} -- {what it displays}
  - {widget-name} -- {what it displays}

Data: {API integration / mocked with realistic data}

Does this look right? Anything you'd change?
```

Wait for confirmation before proceeding.

## Step 3: Set Up the Project

### 3a. Scaffold with the kit

```bash
npx @waniwani/kit@latest init {project-name} --yes
cd {project-name}
```

Keep `@latest`: without it npx can reuse a kit it cached earlier. Then read the `@waniwani/sdk` line in the new `package.json`. It must be `^1` or higher. Kit 2.0.0 and 2.0.1 write `^0.25.0`, one major behind. If you see that, set it to `^` followed by the version that `npm view @waniwani/sdk version` prints, before the first install. Never start from a copy of another app or of the old `mcp-distribution-template` repo: they pin old versions.

`init` writes `waniwani.config.ts`, one tool (`tools/search-products.ts`) and one widget (`widgets/product-list/`), and installs. Run it with `.` instead of a name to scaffold into the current folder. See [the kit quickstart](https://docs.waniwani.ai/kit/quickstart) for the flags.

### 3b. Set up .env

```bash
cp .env.example .env
```

Ask the user to put their `WANIWANI_API_KEY` in `.env` themselves. Never ask them to paste the key in the chat, and never print `.env`. Without a key the app still runs: flows need an explicit `store` (Step 5) and tracking is a no-op.

### 3c. Name the app

In `waniwani.config.ts`, set `name` (kebab-case, the MCP server id) and `title` (what hosts show to people). `init` already wrote both from the project name; adjust them if needed.

## Step 4: Remove Demo Content

Delete the starter tool and widget once the real ones exist (keep them until Step 6 if you want a working reference):

```bash
rm tools/search-products.ts
rm -rf widgets/product-list
```

## Step 5: Scaffold the Flow

Create the flow at `flows/{flow-name}.ts`. A file under `flows/` that default-exports a compiled flow is registered as a tool, named after the flow's `id`.

**Flow structure:**

```typescript
import { createFlow, START, END } from "@waniwani/sdk/mcp";
import { z } from "zod";

export default createFlow({
  id: "{flow_id}",
  title: "{Flow Title}",
  description: "{When should the AI trigger this? Be specific and action-oriented.}",
  state: {
    // All data the flow collects or computes
    // Every field needs .describe() -- this is what the AI reads
  },
})
  .addNode("welcome", ({ interrupt }) =>
    // Open-ended welcome that extracts initial info from the user's message
    interrupt({
      field1: { question: "...", context: "..." },
      field2: { question: "...", context: "..." },
    })
  )
  // ... additional nodes for each step
  .addNode("show_{widget}", ({ state, showWidget }) =>
    showWidget({
      tool: "{widget-name}",
      data: { /* widget props from state */ },
      field: "{fieldToUpdate}",
    })
  )
  .addEdge(START, "welcome")
  // ... edges connecting all nodes
  .addEdge("{lastNode}", END)
  .compile();
```

**Design principles for a top-tier flow:**

1. **Open-ended welcome** -- The first node should be conversational. Use `context` in interrupts to tell the AI what info to extract from the user's initial message, rather than asking robotic questions.
2. **Gather in batches** -- Group related fields in a single interrupt node (e.g. ask about the pet's name, breed, and age together).
3. **Validate early** -- If a field needs validation (API lookup, format check), do it in a processing node right after collection. Return errors via state so the flow can re-ask.
4. **Show, don't tell** -- Use widgets for any step where visual presentation matters (pricing comparison, confirmation, summaries). A widget step is always more compelling than text.
5. **Answers given up front** -- If the user says "I need insurance for my golden retriever Max", the model can send species, breed and name in one call: the flow holds the answers it has not asked yet and fills each question in when it gets there, so the user is never asked again. The model learns field names from the responses, so an open first question that should collect several answers lists their field names in its `context`.

`compile()` with no argument uses hosted flow state and needs `WANIWANI_API_KEY`. To run without a key, import `MemoryKvStore` from `@waniwani/sdk/mcp` and call `.compile({ store: new MemoryKvStore() })`.

### If mocking data

Create `lib/{flow-name}/data.ts` with realistic mock data:

```typescript
// Mock data -- replace with real API calls
export const MOCK_PLANS = [
  { id: "basic", name: "Basic", price: 29, features: [...] },
  { id: "premium", name: "Premium", price: 59, features: [...] },
];

// Deterministic selection for consistent demo experience
export function pick<T>(list: T[], seed: string): T {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash << 5) - hash + seed.charCodeAt(i);
    hash |= 0;
  }
  return list[Math.abs(hash) % list.length];
}
```

Use data from the user's website to make mocks realistic (real product names, realistic prices, actual feature lists).

### If integrating a real API

Create `lib/{flow-name}/api.ts`:

```typescript
const API_BASE = process.env.{SERVICE}_API_URL;
const API_KEY = process.env.{SERVICE}_API_KEY;

export async function fetchPricing(params: PricingParams): Promise<PricingResult> {
  const res = await fetch(`${API_BASE}/pricing`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${API_KEY}`,
    },
    body: JSON.stringify(params),
  });
  if (!res.ok) throw new Error(`API error: ${res.status}`);
  return res.json();
}
```

Add the env vars to `.env` and `.env.example`.

## Step 6: Scaffold Widgets

Each widget is a folder under `widgets/`, named after the tool it becomes: `widget.ts` holds the contract, `ui.tsx` the component. The starter's `widgets/product-list/` is a complete example.

### Contract -- `widgets/{widget-name}/widget.ts`

```typescript
import { defineWidget } from "@waniwani/kit";
import { z } from "zod";

export default defineWidget({
  title: "{Widget title}",
  description: "{When the AI should show it, and what it must not repeat in text}",
  data: {
    // One schema: the tool's input, its structured output, and the props ui.tsx gets
  },
  hints: { readOnly: true },
});
```

### Component -- `widgets/{widget-name}/ui.tsx`

```tsx
import { useLayout, useOpenExternal, useWidget } from "@waniwani/kit/web";
import widget from "./widget.js";

export default function {WidgetName}() {
  const { data } = useWidget(widget);
  const openExternal = useOpenExternal();
  const { theme } = useLayout();

  if (!data) return null;

  return (
    <div className={theme === "dark" ? "dark" : ""}>
      {/* Widget UI */}
    </div>
  );
}
```

**Key points:**
- `useWidget(widget)` gives typed data from the contract; no generated helpers.
- Import every widget hook from `@waniwani/kit/web` (`useOpenExternal`, `useSendFollowUpMessage`, `useWidgetState`, `useWaniwani`, `getServerUrl`, ...).
- A flow shows a widget with `showWidget({ tool: "{widget-name}", ... })`, using the folder name.

### Styles

Style widgets with Tailwind utilities in `ui.tsx`. Brand colors go in the project stylesheet as theme tokens; see [the kit styling page](https://docs.waniwani.ai/kit/styling). Apply the brand colors and tone extracted from the user's website by the background agent.

## Step 7: Register Everything

Nothing to register. The kit reads the folders: every file in `tools/`, every folder in `widgets/` and every compiled flow in `flows/` becomes a tool, and the server is wrapped with `withWaniwani` for tracking. Run the build check to see what it found:

```bash
npx waniwani check
```

It lists every tool, widget and flow, and fails with a clear message on a broken contract or a `showWidget` that names a widget that does not exist.

## Step 8: Endpoints (only if a widget calls the server)

When a widget needs its own server (a booking, a price lookup), add `api/{path}.ts` with `defineEndpoint` and call it from the widget with ``fetch(`${getServerUrl()}/api/{path}`)``. See [the kit endpoints page](https://docs.waniwani.ai/kit/endpoints).

## Step 9: Build and Test

```bash
npx waniwani check
npm run dev
```

Test the flow:
1. `waniwani dev` serves the app locally. In a folder linked to an agent (`npx waniwani connect`), it also opens the Waniwani playground pointed at the local server.
2. Trigger the flow by describing the use case naturally
3. Walk through each step, verify widgets render correctly
4. Check branding matches the user's website
5. Verify the Waniwani dashboard receives events at [app.waniwani.ai](https://app.waniwani.ai)

## Step 10: Instrument Tracking (Sub-Agent)

Once the flow builds and runs, instrument funnel events across it. Launch a **sub-agent** (background is fine) with this prompt:

```
Fetch https://docs.waniwani.ai/sdk/tracking/instrumentation and
https://docs.waniwani.ai/sdk/tracking/events first, then instrument Waniwani funnel
events across every createFlow app in this project. Inventory the flows, map nodes to
the event taxonomy, insert guarded track calls with metadata from flow state
(lead_qualified with externalId/email/name at the node where the qualification
bar is met, identify as soon as a stable id exists, price_shown / prices_compared /
option_selected where the numbers are, converted only on real conversion), ensure
withWaniwani(server) wraps the server, run typecheck, and report the node -> event
mapping you applied.
```

Review the sub-agent's node -> event mapping before moving on. Rules of thumb if you adjust by hand: `lead_qualified` fires once, at the qualification bar (often the CRM push node), never at flow entry; every call is guarded with `waniwani?.`; never pass `sessionId` inside a flow.

## Step 11: Print Summary

After completing all steps, print:
- The project name
- Brand colors and assets applied
- Flow structure (nodes and edges)
- Tracking instrumentation applied (node -> event mapping)
- Widgets created
- Data source (mocked or API-integrated)
- How to run: `npm run dev`
- How to deploy: see [the kit deploy page](https://docs.waniwani.ai/kit/deploy) (Vercel or Docker)
- Next steps: refine the flow, add more widgets, connect real APIs

## Important Notes

- **The app is a kit app**: `tools/`, `widgets/<name>/` (`widget.ts` + `ui.tsx`), `flows/`, `api/`, and `waniwani.config.ts`. `.waniwani/` is build output and stays out of git.
- **Widget data comes from `useWidget(widget)`** from `@waniwani/kit/web`, typed by the widget's own contract.
- **Every widget hook comes from `@waniwani/kit/web`**, tracking (`useWaniwani`) included.
- **Brand extraction runs in the background** -- use the results when scaffolding widgets and styles.
- **Mock data should be realistic** -- use actual product names, prices, and features from the user's website.

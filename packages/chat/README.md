# @waniwani/chat

The Waniwani chat widget: the `WaniwaniChat` and `ChatEmbed` React components, their themes, and `embed.js`, the script tag for any website.

```bash
npm install @waniwani/chat
```

`react`, `ai`, `@ai-sdk/react` and `zod` are peer dependencies. Up to `@waniwani/sdk` 0.25 the chat shipped inside the SDK as `@waniwani/sdk/chat`. `@waniwani/sdk` 1.0 removes that path, and the `migrate-waniwani-sdk-0.25-to-1.0` skill moves a project to this package (`npx skills add Waniwani-AI/sdk -s migrate-waniwani-sdk-0.25-to-1.0`).

## Usage

Hosted tier (recommended). Configure the agent in the dashboard, then pass a token:

```tsx
import { WaniwaniChat } from "@waniwani/chat";
import "@waniwani/chat/styles.css";

<WaniwaniChat
  token="wwp_..."
  channelId="..."
  overrides={{
    appearance: { theme: "light", variables: { primaryColor: "#0a6c74" } },
  }}
/>;
```

Bring-your-own-backend primitive:

```tsx
import { ChatEmbed } from "@waniwani/chat";

<ChatEmbed
  api="/api/my-chat"
  title="Support"
  welcomeMessage="Hi! How can I help?"
  appearance={{ theme: "light", variables: { primaryColor: "#0a6c74" } }}
  allowAttachments
  onMessageSent={(msg) => console.log(msg)}
/>;
```

Any other website loads the embed with the snippet from the dashboard. It points at `app.waniwani.ai/embed.js`, a loader that serves the newest `@waniwani/chat/dist/embed.js`.

### Which script tag the embed reads

`embed.js` keeps a reference to its own `<script>` element while the bundle evaluates, and every `init()` reads the `data-*` attributes from that element. A page can add the tag with JavaScript and call `WaniWani.chat.init()` from its `onload` handler. The loader copies its attributes onto the bundle's tag, so the attributes on the dashboard snippet are the ones the chat reads. Other scripts on the page have no effect, a third-party script whose src contains `embed` included.

This needs a classic `<script>` tag. A tag with `type="module"` or one inside a shadow root gives the bundle no reference to itself, and the chat then reads a script that carries `data-token`, or no tag at all.

The React components (`WaniwaniChat`, `ChatEmbed`) read no `<script>` tag. Pass their options as props.

The "powered by" logo loads from the origin of the chat API (`app.waniwani.ai` or `eu.app.waniwani.ai`). A page with a Content Security Policy lists that host in `img-src` as well as in `connect-src`. An API URL outside the platform's `/api/mcp/` path loads the logo from `app.waniwani.ai`.

### Browser tests

`e2e/` runs the built `embed.js` in Chrome against host pages that carry other scripts. It drives the Chrome installed on the machine, so it downloads no browser:

```bash
bun run --cwd packages/chat build
bun run --cwd packages/chat test:e2e
```

## Architecture

```
packages/chat/
├── src/
│   ├── index.ts              # Public exports (WaniwaniChat, ChatEmbed, ChatTheme, theme utils)
│   ├── @types.ts             # ChatBaseProps, ChatEmbedProps, ChatTheme, ChatClassNames
│   ├── theme.ts              # Default/dark themes + CSS variable generation
│   ├── tailwind.css          # Tailwind theme mapping (--ww-* vars → Tailwind tokens)
│   ├── embed/                # <script> IIFE embed (embed.js) + config resolution
│   ├── lib/
│   │   └── utils.ts          # cn() helper (clsx + tailwind-merge, ww prefix)
│   ├── ai-elements/
│   │   ├── conversation.tsx  # Scrollable message container (use-stick-to-bottom)
│   │   ├── message.tsx       # Message wrapper + bubble content + Streamdown renderer
│   │   └── prompt-input.tsx  # Composable input (textarea, submit, attachments)
│   └── layouts/
│       ├── waniwani-chat.tsx # Hosted-tier chat (recommended)
│       └── chat-embed.tsx    # Borderless bring-your-own-backend primitive
├── e2e/                      # Browser tests: the built embed.js in Chrome (bun run test:e2e)
├── scripts/                  # Post-build: inline the CSS into embed.js, check the browser bundle
└── .storybook/               # Dev-only playground (bun run storybook)
```

The chat imports nothing outside this package except `@waniwani/core`, the private wire contract it shares with `@waniwani/sdk` (tracking client, WebMCP bridge, document types). The build inlines it, code and types.

## Theming

Styling is token-based. Pass `appearance` — a preset plus per-property `variables` — to the React components, `init({ appearance })` to the `<script>` embed, or set the `--ww-*` custom properties directly in your own CSS. The same shape works everywhere.

```ts
appearance: { theme: "dark", variables: { primaryColor: "#ff6b6b" } }
```

### `appearance.variables` (`ChatTheme`)

| Property | CSS variable | Default (light) |
| --- | --- | --- |
| `primaryColor` | `--ww-primary` | `#6366f1` |
| `primaryForeground` | `--ww-primary-fg` | `#1f2937` |
| `backgroundColor` | `--ww-bg` | `#ffffff` |
| `textColor` | `--ww-text` | `#1f2937` |
| `mutedColor` | `--ww-muted` | `#6b7280` |
| `borderColor` | `--ww-border` | `#e5e7eb` |
| `borderWidth` | `--ww-border-width` | `0` |
| `boxShadow` | `--ww-shadow` | `none` |
| `userBubbleColor` | `--ww-user-bubble` | `#f4f4f4` |
| `userBubbleTextColor` | `--ww-user-bubble-text` | `#1f2937` |
| `assistantBubbleColor` | `--ww-assistant-bubble` | `#f3f4f6` |
| `assistantBubbleTextColor` | `--ww-assistant-bubble-text` | `#1f2937` |
| `inputBackgroundColor` | `--ww-input-bg` | `#f9fafb` |
| `borderRadius` | `--ww-radius` | `16px` |
| `messageBorderRadius` | `--ww-msg-radius` | `8px` |
| `messagePaddingX` | `--ww-msg-pad-x` | `16px` |
| `messagePaddingY` | `--ww-msg-pad-y` | `12px` |
| `messageMaxWidth` | `--ww-msg-max-width` | `80%` |
| `fontFamily` | `--ww-font` | system stack |
| `fontSize` | `--ww-font-size` | `1rem` |
| `lineHeight` | `--ww-line-height` | `1.5` |
| `headerBackgroundColor` | `--ww-header-bg` | `#ffffff` |
| `headerTextColor` | `--ww-header-text` | `#1f2937` |
| `statusColor` | `--ww-status` | `#22c55e` |
| `toolCardColor` | `--ww-tool-card` | `#f4f4f5` |

CSS variables are bridged to Tailwind tokens in `tailwind.css`, so components use `ww:`-prefixed Tailwind classes that resolve to the `--ww-*` values at runtime.

### `appearance.assistantBubble`

Assistant messages render as plain text by default. Set `assistantBubble: true` to render them in a filled bubble styled by `assistantBubbleColor` / `assistantBubbleTextColor`, matching the user bubble's radius and padding.

### Deep customization

- **React** — pass `classNames` (`ChatClassNames`) to target individual slots: `root`, `header`, `message`, `userBubble`, `assistantBubble`, `input`.
- **`<script>` embed** — the widget renders in a Shadow DOM, so host-page selectors can't reach internals. Set `--ww-*` variables (they inherit through the boundary), or inject a stylesheet with `data-css="https://.../sheet.css"` and target the stable semantic classes: `.ww-header`, `.ww-input`, `.ww-message-user .ww-bubble`, `.ww-message-assistant .ww-bubble`.
  Inherited text properties cross the boundary too. The embed pins the ones nothing else in the widget sets: weight (400), style, variant, letter and word spacing, case, indent, alignment (`start`) and text shadow. Font, colour, size and line height come from the `--ww-*` theme variables. A `data-css` stylesheet can still override any of them with a `:host { … }` rule.

See [docs.waniwani.ai/sdk/chat/embed](https://docs.waniwani.ai/sdk/chat/embed) and [docs.waniwani.ai/sdk/chat/react](https://docs.waniwani.ai/sdk/chat/react) for the full customization guide and script-tag options.

## Data flow

1. `ChatEmbed` creates a `DefaultChatTransport` (from the `ai` SDK) pointed at the chat API.
2. `useChat` (from `@ai-sdk/react`) manages message state and streaming.
3. User input → `sendMessage()` → API → streamed response → rendered via `Streamdown` markdown.
4. Tool invocations group into a collapsible chain of thought; MCP App widgets render inline.
5. The conversation auto-scrolls to new messages (`use-stick-to-bottom`).
6. `PromptInput` supports file attachments via file picker, paste, and drag & drop.

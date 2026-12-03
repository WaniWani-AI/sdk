---
"@waniwani/chat": minor
---

`WaniwaniChat` is now `embed.js` as a React component. `overrides` takes every option `WaniWani.chat.init()` takes, with the same names and types, and its type is derived from the script's config, so a new script option is a React prop the day it ships. That includes `mode` (`"inline"`, `"composer"`, `"floating"`, `"off"`), `panelLayout`, `composer`, `sendIcon`, `suggestionsPosition`, `menu`, `avatar`, the `welcome*` options, `messagesUrl`, `css`, `height`, `webmcp`, `agentBeacon` and the `dock*` options. Every mode renders the components the script mounts, and the component starts WebMCP and the agent beacon as `init()` does. The ref gains `open`, `close`, `toggle`, `setVisitorId` and `getVisitorId`. `visitorId`, `appearance.variables` and `--ww-*` / `--ww-composer-*` CSS work as on the script. The panel of `composer` and `floating` renders at the end of `<body>`, so `--ww-*` properties it should use go on `:root`.

The inline chat now looks like the script's inline chat: an 8px input radius (`--ww-input-radius: 0.5rem`; set it back to `1rem` on `[data-waniwani-chat]` in a stylesheet loaded after `styles.css` to keep the old radius), the pill welcome screen when you pass no `welcome`, and, with an `appearance.theme`, the script's rounded card (`border-radius: 16px`, overridable with `appearance.variables.borderRadius`). Without a theme, the corners follow your own CSS, as on the script. `className` stays on the chat root. `headerActions`, `welcome`, `classNames` and `allowAttachments` keep working inline.

The chat panel of `composer` and `floating` mode, from the script or from React, now closes when the visitor presses anywhere outside it, in both the `modal` and `sidebar` layouts.

`@waniwani/chat/styles.css` no longer resets the host page. Its Tailwind base reset now applies only inside the widget, so a React app keeps its own headings, margins, lists and line height, as a page with `embed.js` does. If your page relied on that reset (headings that inherit size and weight, lists without bullets), add your own reset.

```tsx
<WaniwaniChat
  token="wwp_..."
  channelId="..."
  visitorId={() => amplitude.getDeviceId()}
  overrides={{
    mode: "composer",
    panelLayout: "sidebar",
    composer: { variant: "outline" },
    sendIcon: "right",
    appearance: { theme: "light" },
  }}
/>
```

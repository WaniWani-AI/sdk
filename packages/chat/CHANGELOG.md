# @waniwani/chat

## 1.11.1

### Patch Changes

- [#266](https://github.com/WaniWani-AI/sdk/pull/266) [`46d949d`](https://github.com/WaniWani-AI/sdk/commit/46d949dd1ae8fbc3ad40b70f55d927bb7ed92d0d) Thanks [@Scythe14](https://github.com/Scythe14)! - The chat sends the user's language to the widgets it shows, in the MCP Apps host context (`hostContext.locale`). It is the `locale` the page sets on the chat, or the browser's language. Before, the chat sent none, so `useUser().locale` was `en-US` for every visitor. A widget that formats or translates with it now follows the visitor's language.

## 1.11.0

### Minor Changes

- [#264](https://github.com/WaniWani-AI/sdk/pull/264) [`faaa873`](https://github.com/WaniWani-AI/sdk/commit/faaa8730ee3cf77d7b4feb1822abd24d2c91de8a) Thanks [@pancakeInDev](https://github.com/pancakeInDev)! - MCP App widgets can render behind a sandbox proxy page on an origin of their own. Set `mcp.sandboxUrl` on `ChatEmbed` to the URL of that page: each widget frame then loads the proxy page, the chat fetches the resource from `mcp.resourceEndpoint` as JSON (`{ uri, html, csp }`) with `credentials: "same-origin"` (cookies go with it only for an endpoint on the page's origin), and the proxy page renders the HTML in an inner frame sandboxed with `allow-scripts allow-forms` (an opaque origin), under a Content Security Policy built from the domains the widget declares in `_meta.ui.csp`. Without `sandboxUrl`, nothing changes.
  
  In a `readOnly` chat, a widget's `tools/call` and `ui/message` requests now get a JSON-RPC error instead of running. Links still open.

## 1.10.1

### Patch Changes

- [#247](https://github.com/WaniWani-AI/sdk/pull/247) [`510a784`](https://github.com/WaniWani-AI/sdk/commit/510a784beaba9ebb93cc229843f3e7dfc0bf2b82) Thanks [@pancakeInDev](https://github.com/pancakeInDev)! - The chat now sends `visitor.idSource` with each request: `customer` when the page set the visitor ID through `visitorId` or `setVisitorId()`, `generated` when the chat made it. Waniwani uses it to send chat events to the right visitor in your analytics tool, because an analytics ID and the chat's own visitor ID can both be random UUIDs. Nothing changes for your page.

- [#248](https://github.com/WaniWani-AI/sdk/pull/248) [`0aa3a08`](https://github.com/WaniWani-AI/sdk/commit/0aa3a0841dc5857fbcdfde2f210d6e6ddbd0f0fb) Thanks [@pancakeInDev](https://github.com/pancakeInDev)! - A link that a widget opens (a button in an MCP App widget, through `ui/open-link`) now emits `link.clicked` to `onEvent`, with the address that opens, as a link in an assistant message does. Before, only links in the message text emitted it.

## 1.10.0

### Minor Changes

- [#236](https://github.com/WaniWani-AI/sdk/pull/236) [`9569869`](https://github.com/WaniWani-AI/sdk/commit/956986979d84321df5a5371af2f22a971f0763ee) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - The chat applies the channel's link tracking settings. When a channel sets query parameters for its links (UTM parameters, for example), every link in the conversation gets them before the visitor opens it: `sameSiteLinks` on links to the page's own host, `allLinks` on every other link, with `{{page_url}}` replaced by the visitor's page address. A parameter the link already has keeps its own value, and `mailto:`, `tel:` and in-page anchors stay as written. The links an MCP App widget opens get the same parameters, and `link.clicked` reports the tagged address. The settings come from `/config` with no change on the page. Code can also set them: a `linkTracking` option on `init()` and on `WaniwaniChat`'s `overrides`, and a `linkTracking` prop on `ChatEmbed`.
  
  An MCP App widget can open only `http:`, `https:`, `mailto:` and `tel:` links through `ui/open-link`. The chat drops a `javascript:` or `data:` URL instead of passing it to `window.open`.

## 1.9.0

### Minor Changes

- [#232](https://github.com/WaniWani-AI/sdk/pull/232) [`893587e`](https://github.com/WaniWani-AI/sdk/commit/893587e6f601b96b7f3a15fac89a433a2fd1cd56) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - The in-page box of `composer` mode exposes four part classes, so a page can restyle it from CSS: `ww-composer-box` (the box), `ww-composer-field` (the row inside it), `ww-composer-input` (the text field, or the label in trigger form) and `ww-composer-send` (the send button). They work from a stylesheet loaded after `styles.css` in React, and from the `data-css` file on the script tag. The box's send button also follows `sendIcon` (`data-send-icon`) now, as the panel's already did, so `"right"` draws a right arrow in both places.

## 1.8.0

### Minor Changes

- [#229](https://github.com/WaniWani-AI/sdk/pull/229) [`40c1bd4`](https://github.com/WaniWani-AI/sdk/commit/40c1bd4d2af4e0991abca0eaee0993af6e3d8372) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - `WaniwaniChat` is now `embed.js` as a React component. `overrides` takes every option `WaniWani.chat.init()` takes, with the same names and types, and its type is derived from the script's config, so a new script option is a React prop the day it ships. That includes `mode` (`"inline"`, `"composer"`, `"floating"`, `"off"`), `panelLayout`, `composer`, `sendIcon`, `suggestionsPosition`, `menu`, `avatar`, the `welcome*` options, `messagesUrl`, `css`, `height`, `webmcp`, `agentBeacon` and the `dock*` options. Every mode renders the components the script mounts, and the component starts WebMCP and the agent beacon as `init()` does. The ref gains `open`, `close`, `toggle`, `setVisitorId` and `getVisitorId`. `visitorId`, `appearance.variables` and `--ww-*` / `--ww-composer-*` CSS work as on the script. The panel of `composer` and `floating` renders at the end of `<body>`, so `--ww-*` properties it should use go on `:root`.
  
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

### Patch Changes

- [#231](https://github.com/WaniWani-AI/sdk/pull/231) [`fcfc57b`](https://github.com/WaniWani-AI/sdk/commit/fcfc57bde300fb8d4498777eeda1bdae7ed8d8e4) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - `WaniwaniChat` and `ChatEmbed` now join their classes the way `embed.js` does, so a React page renders the same classes as the script tag. The React build used `tailwind-merge`, which dropped a widget class whenever two set the same property. The script kept both and let the stylesheet decide. In composer mode this put the suggestion pills 14px further out on each side in React than on the script tag. React now matches the script there and everywhere else the two differed, including in markdown answers. `tailwind-merge` is no longer bundled.

## 1.7.1

### Patch Changes

- [#226](https://github.com/WaniWani-AI/sdk/pull/226) [`86ddfa2`](https://github.com/WaniWani-AI/sdk/commit/86ddfa258e643f72a9c44188ce5a2601de31c247) Thanks [@pancakeInDev](https://github.com/pancakeInDev)! - `embed.js` now reads the `data-*` attributes of its own `<script>` tag when the page adds the tag with JavaScript and calls `WaniWani.chat.init()` from `onload`. Before, a third-party script whose src contains `embed`, or a script that carries `data-token`, could take its place, and the chat started inline with none of the tag's options. A host inline script that calls `init()` right after a static tag now reads that tag too. `WaniwaniChat` and `ChatEmbed` no longer pick up `data-*` attributes from a script on the host page. The "powered by" logo loads from the origin of the chat API, so an EU embed sends no request to the US host. If your page sets a Content Security Policy and uses the EU API, add `https://eu.app.waniwani.ai` to `img-src`.

## 1.7.0

### Minor Changes

- [#221](https://github.com/WaniWani-AI/sdk/pull/221) [`9a97065`](https://github.com/WaniWani-AI/sdk/commit/9a97065add3266cb67354a7bd66c4441c51d4e71) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - The suggestion row is now one line of pills that scrolls sideways, on every surface: the floating dock, the composer, the inline embed and `ChatEmbed`. Each pill shows its full label up to the width of the input, so a long follow-up no longer wraps inside its pill, and six pills no longer cover half a phone screen. An edge fades while pills are scrolled past it, the mouse wheel scrolls the row on desktop, and the row snaps to each pill on touch screens. Clicking a pill still sends it.
  
  `suggestionsLayout` (`data-suggestions-layout` on the script tag, `layout` on `Suggestions`) is deprecated and has no effect; it is removed in 2.0.0. The new `--ww-suggestion-fade` variable sets the width of the edge fade (default `1.75rem`).

## 1.6.1

### Patch Changes

- [#219](https://github.com/WaniWani-AI/sdk/pull/219) [`ff8b8ce`](https://github.com/WaniWani-AI/sdk/commit/ff8b8ceab4aa0ee06ee3c614efc74b1be770b33b) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - The chat sends every turn through its `api` route (`https://app.waniwani.ai/api/mcp/chat` by default) and never connects to the agent runtime directly. A page's Content-Security-Policy only needs the app's origin in `connect-src`: `https://app.waniwani.ai`, or the EU app's origin for an EU org. The `sessionApi` prop on `WaniwaniChat` is deprecated and ignored, and goes away in 2.0.0.

- [#217](https://github.com/WaniWani-AI/sdk/pull/217) [`5cf6a46`](https://github.com/WaniWani-AI/sdk/commit/5cf6a469c1bd2c91a3507b59da37632a4ebf6de6) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - On a touch device, Cmd or Ctrl + Enter now sends the message from the composer and the chat input. Return alone still adds a line there, so a tablet with a hardware keyboard can send without the send button.

## 1.6.0

### Minor Changes

- [#215](https://github.com/WaniWani-AI/sdk/pull/215) [`fb08dc8`](https://github.com/WaniWani-AI/sdk/commit/fb08dc8e6240458c6cd19cd6b50b2e0316951b0b) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - The composer (`mode: "composer"`) now plays an entrance when it comes on screen: it rises into place on the floating bar's curve, the `glow` variant runs its border sweep at the same moment, and the suggestion pills fade in one by one after it. A composer below the fold waits until the visitor scrolls to it, and plays the entrance once. With reduced motion the composer appears at once. Nothing to change in your config.

- [#213](https://github.com/WaniWani-AI/sdk/pull/213) [`98c13f9`](https://github.com/WaniWani-AI/sdk/commit/98c13f95e701ee64076492cddfe04b24f885b88d) Thanks [@reztin](https://github.com/reztin)! - The chat can show its own text for a tool call instead of the tool's name. Set `toolLabels` (a map of tool name to text) on `WaniwaniChat`, `ChatEmbed` or the embed config, or let the channel's `/config` response send it. A tool with no entry keeps its title, or its name in words, as before.

### Patch Changes

- [#216](https://github.com/WaniWani-AI/sdk/pull/216) [`734ed9f`](https://github.com/WaniWani-AI/sdk/commit/734ed9fed54874d622902e1f10c0030e991bafc7) Thanks [@pancakeInDev](https://github.com/pancakeInDev)! - The chat talks straight to the agent runtime again. The runtime moved to a newer message stream format that the bundled client refused, so every message went through the chat route instead, the `waniwani-session` key was never written, and on a channel without thread history a conversation did not reopen after a reload. Nothing to change in existing code: a page that loads `embed.js` through the platform's loader gets the fix on its own.

## 1.5.0

### Minor Changes

- [#207](https://github.com/WaniWani-AI/sdk/pull/207) [`7975faf`](https://github.com/WaniWani-AI/sdk/commit/7975faf098d46b4e40fb62c5e7409741c72c4a87) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - The chat keeps less in the browser, under fixed names, and nothing lives longer than 13 months. The browser keys are `waniwani-visitor-id` (localStorage, 13 months from creation), `waniwani-session` (the chat conversation and the browsing agent's flow session) and `waniwani-config` (sessionStorage, deleted when the tab closes), and the IndexedDB database `waniwani-threads`, which the chat creates only when thread history is on and from which it deletes threads 13 months old. A saved conversation reopens after a reload in the same tab, and a new tab starts a new one. The chat no longer sends `memoryUserId` (in `extra` or in `visitor.client`): an MCP server that needs the anonymous visitor reads `_meta["waniwani/visitorId"]`, and should not treat it as proof of identity. On load the chat deletes the keys older releases wrote (`waniwani-memory-user-id`, `waniwani:eve-conversation:*`, `waniwani:config:*`, `waniwani:webmcp:session` and the `waniwani-memory` database); local thread history saved by older releases is not carried over.

## 1.4.2

### Patch Changes

- [#208](https://github.com/WaniWani-AI/sdk/pull/208) [`9680549`](https://github.com/WaniWani-AI/sdk/commit/9680549d6dc3b553e50609e655c8e94ad32ca6b5) Thanks [@claude](https://github.com/apps/claude)! - `dist/embed.js` ships without a source map. Sites that load the embed from jsDelivr no longer point browsers at `embed.js.map`, which carried the chat's full source. Nothing changes for you: the embed tag stays the same, and the React entry (`@waniwani/chat`) keeps its maps for your own bundler.

## 1.4.1

### Patch Changes

- [#204](https://github.com/WaniWani-AI/sdk/pull/204) [`eb61901`](https://github.com/WaniWani-AI/sdk/commit/eb61901c300666e65d3e70b8c2688e45960e0183) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - On iPhones, the chat panel's background now runs under the keyboard, so the host page no longer shows through the translucent iOS 26 keyboard and Safari's address bar. Tapping the input no longer makes the panel jump while the keyboard opens, and when the keyboard closes the composer slides straight back down instead of waiting for iOS to report the new viewport. While the keyboard is up, the line under the composer (powered-by and AI disclaimer) is hidden; it comes back as the keyboard closes. Nothing to change in existing code.

## 1.4.0

### Minor Changes

- [#199](https://github.com/WaniWani-AI/sdk/pull/199) [`006ae0d`](https://github.com/WaniWani-AI/sdk/commit/006ae0d7a47eb4fcaa23ad5cf80d49ce6591279a) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - The chat panel feels native on phones. Nothing to change in existing code.
  
  - The full-screen panel fills the space above the soft keyboard and follows it, so the header and input stay in view, and the page behind it no longer scrolls.
  - The panel slides up on phones, and the keyboard stays up when a tap opens it.
  - A streaming answer no longer fights the visitor's scroll. Scroll up to read and the thread stays put; scroll back down and it follows again.
  - On a touch keyboard, Return adds a line and the send button sends.
  - Controls dim when pressed, small buttons get a 44px touch area, the dock clears the iPhone home indicator, and the hover styles of a few buttons now apply.

- [#202](https://github.com/WaniWani-AI/sdk/pull/202) [`e926d0c`](https://github.com/WaniWani-AI/sdk/commit/e926d0cceebe92e495282b7017e747663c8d11f9) Thanks [@pancakeInDev](https://github.com/pancakeInDev)! - `data-panel-dockable="true"` adds a header button that lets the visitor move the open panel between the centered modal and the right-hand sidebar; `data-panel-layout` is where it starts. Off by default, so nothing changes without the attribute. New wording keys `launcher.toSidebar` and `launcher.toModal`, new part `ww-layout-toggle`, new `onEvent` event `panel.layout.changed`.

## 1.3.0

### Minor Changes

- [#194](https://github.com/WaniWani-AI/sdk/pull/194) [`07663fa`](https://github.com/WaniWani-AI/sdk/commit/07663fa2d5f4cdc0852072d59be7f45de944fe9a) Thanks [@pancakeInDev](https://github.com/pancakeInDev)! - The AI disclaimer under the input can carry a link. Write it as `[label](https://…)` in `data-disclaimer` (script tag) or in the `disclaimer` prop (React), for example `data-disclaimer="AI agent. It can make mistakes. [Learn more](https://example.com/ai-notice)"`. The label renders as a link that opens in a new tab, with the part class `ww-disclaimer-link` for your `data-css` stylesheet. Only `http` and `https` URLs become links; any other text stays as it is. Wordings without a link are unchanged.

### Patch Changes

- [#190](https://github.com/WaniWani-AI/sdk/pull/190) [`1697c92`](https://github.com/WaniWani-AI/sdk/commit/1697c92b06abc742348ef182eb90f39dae120268) Thanks [@andrewdw](https://github.com/andrewdw)! - Fix the `Maximum update depth exceeded` error (React error 185) in the composer when a tool types into it fast, for example a dictation tool or an automation agent. The error also lost some of the typed characters. You do not have to change your code.

## 1.2.1

### Patch Changes

- [#191](https://github.com/WaniWani-AI/sdk/pull/191) [`192af59`](https://github.com/WaniWani-AI/sdk/commit/192af59d8424fada58b9af569a7b5a959f691b45) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - `WaniwaniChat` accepts `overrides.headerActions`: React nodes placed at the right end of the sticky header, in the same row and alignment as the New chat and history buttons. Setting it shows the header; `hideHeader` still hides it.
  
  The header's New chat, history and actions-menu buttons share one 32px square style with a working hover and focus state. New chat uses a compose icon in place of the plus, and the three buttons drop the native browser tooltip; their `aria-label` still names them.

## 1.2.0

### Minor Changes

- [#188](https://github.com/WaniWani-AI/sdk/pull/188) [`a18fcca`](https://github.com/WaniWani-AI/sdk/commit/a18fccae9657de0d9f415983aeee971777fa823a) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - Open the chat in a sidebar. Set `data-panel-layout="sidebar"` (or `panelLayout: "sidebar"` in `WaniWani.chat.init()`) with `data-mode="floating"` or `data-mode="composer"`, and a send from the bar or the box slides a full-height panel in from the right edge of the page. The default stays `modal`. Set the width with `--ww-sidebar-width` (default `440px`). Phones still get the full-screen sheet.

## 1.1.0

### Minor Changes

- [#185](https://github.com/WaniWani-AI/sdk/pull/185) [`0225f57`](https://github.com/WaniWani-AI/sdk/commit/0225f57adacf8d216a7346ec421c0b4fcb4e1e4e) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - The chat is built and tested on AI SDK 7 (`ai` 7, `@ai-sdk/react` 4), and keeps working on AI SDK 6 (`ai` 6.0.141 and later, `@ai-sdk/react` 3). The peer ranges stay the same, so you upgrade with no code change, whichever major your app runs.
  
  - On AI SDK 6, an answer from an AI SDK 7 server now renders. The chat strips the fields AI SDK 6 rejects (`toolMetadata` on MCP tool calls, `citations`, `inputEncoding`, the `interrupted` finish reason) and skips the chunk types it has no schema for (`custom`, `reset-step`, `reasoning-file`, `steering-message`, `tool-approval-response`). Before, a tool call that carried `toolMetadata` failed the whole answer.
  - On AI SDK 7, the message list ignores `custom`, `reasoning-file`, `steering-message` and other part types it does not draw, and still renders the text and the MCP App widgets around them.
  - A page tool call (`onToolCall`) that returns a function, or an object with a function inside, now sends an error result on `@ai-sdk/react` 4 too, as it already did on version 3.
  - `embed.js` carries AI SDK 7 and streams, renders tool calls and renders MCP App widgets against AI SDK 6 and AI SDK 7 servers. It grows by about 20 KB.

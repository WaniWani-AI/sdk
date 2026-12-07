---
"@waniwani/chat": minor
---

The chat applies the channel's link tracking settings. When a channel sets query parameters for its links (UTM parameters, for example), every link in the conversation gets them before the visitor opens it: `sameSiteLinks` on links to the page's own host, `allLinks` on every other link, with `{{page_url}}` replaced by the visitor's page address. A parameter the link already has keeps its own value, and `mailto:`, `tel:` and in-page anchors stay as written. The links an MCP App widget opens get the same parameters, and `link.clicked` reports the tagged address. The settings come from `/config` with no change on the page. Code can also set them: a `linkTracking` option on `init()` and on `WaniwaniChat`'s `overrides`, and a `linkTracking` prop on `ChatEmbed`.

An MCP App widget can open only `http:`, `https:`, `mailto:` and `tel:` links through `ui/open-link`. The chat drops a `javascript:` or `data:` URL instead of passing it to `window.open`.

---
"@waniwani/chat": minor
---

The chat can follow your cookie banner. Give it one of three states: `granted` (the default, so a site that sets nothing keeps its behavior), `pending` (no answer yet) or `denied`.

```html
<script src="…/embed.js" data-token="wwp_…" data-consent="pending" defer></script>
```

```js
WaniWani.chat.setConsent("granted"); // or "denied", from your banner's callback
```

In React, pass the `consent` prop to `WaniwaniChat` or `ChatEmbed`, or call `setConsent()` from `@waniwani/chat`. `getConsent()` returns the state in force. `init({ consent })` works too.

The chat answers messages in every state. In `pending` and `denied` it reads and writes no browser storage, keeps its visitor ID in memory, and sends no `page.viewed`, `suggestion.shown`, `suggestion.clicked` or timing report. `track()` and `identify()` still send when your page calls them. On `granted`, the chat stores its ID (an ID your page set wins, then one from an earlier visit) and sends the held `page.viewed` once. `denied` deletes everything the chat stored, saved conversations included, and picks a new ID.

Set `data-consent="pending"` on the tag: a state you give only later, from code, comes after the chat has already started as `granted`. In React, pass `"pending"` until your banner has answered, because `undefined` means not set. A `data-consent` value the chat does not know counts as `pending`.

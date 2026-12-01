---
"@waniwani/chat": patch
---

`embed.js` now reads the `data-*` attributes of its own `<script>` tag when the page adds the tag with JavaScript and calls `WaniWani.chat.init()` from `onload`. Before, a third-party script whose src contains `embed`, or a script that carries `data-token`, could take its place, and the chat started inline with none of the tag's options. A host inline script that calls `init()` right after a static tag now reads that tag too. `WaniwaniChat` and `ChatEmbed` no longer pick up `data-*` attributes from a script on the host page. The "powered by" logo loads from the origin of the chat API, so an EU embed sends no request to the US host. If your page sets a Content Security Policy and uses the EU API, add `https://eu.app.waniwani.ai` to `img-src`.

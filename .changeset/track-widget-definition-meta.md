---
"@waniwani/sdk": patch
---

`withWaniwani` now adds the widget keys of a tool's definition `_meta` (such as `ui.resourceUri`) to the tool result before it records the `tool.called` event. The recorded output so carries the widget address also when `flushAfterToolCall` sends the event at once, as it does for tools that bind their widget on the definition only. Keys the handler already set in the result still win.

The recorded output is now the result as it was when the event was tracked. The request metadata (`waniwani/sessionId`, location) and the signed widget config (`waniwani/widget`) that `withWaniwani` adds for the client no longer reach the events API, also when the event is sent later. `withWaniwani` also stops changing the object that the handler returns: it adds its keys to a copy. The client gets the same keys and values as before.

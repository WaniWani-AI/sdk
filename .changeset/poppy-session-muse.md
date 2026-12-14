---
"@waniwani/sdk": patch
---

`withWaniwani` now records the calls of a PAP personal agent such as Muse. Before, these `tool.called` events had no session, and the ingest dropped them.

- A call with a `Poppy-Session` header from a known agent gets the session `poppy:<sid>`. The SDK uses the `sid` claim only after it verifies the delegation against the agent's published keys and the Session JWT against the delegated key. It never reads or sends the `sub` claim. A token that does not verify changes nothing, and the tool call continues.
- Muse gets the source `muse`, from its verified token, its `Muse-PersonalAgent` user agent, or its `Muse` client name.
- The request headers now come before the `initialize` client name when the SDK finds the source of a call. The client name is the last client that initialized the server process, and that is not always the caller.

A call with no `Poppy-Session` header does no new work. You do not have to change your code.

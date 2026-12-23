# @waniwani/sdk

## 1.2.0

### Minor Changes

- [#251](https://github.com/WaniWani-AI/sdk/pull/251) [`1c50112`](https://github.com/WaniWani-AI/sdk/commit/1c501126f8142c7466f9aca1c4a23579992bd0c5) Thanks [@Scythe14](https://github.com/Scythe14)! - `prefillable(schema)` names a flow's state field in the tool listing, so the model can send what the user's first message already says on its first call. Before, the field names reached the model only with the flow's first question or widget. When a computed step came first, the model guessed the names, and a value under a wrong name was lost.
  
  ```ts
  state: {
    zipCode: prefillable(z.string().describe("US ZIP code of the home")),
    licensePlate: z.string().describe("License plate"), // not listed
  }
  ```
  
  The listing is public and app directory reviewers read it, so a field you do not mark is never in it. Mark the 2 to 4 fields a user often states up front, never a personal identifier or a computed value. `compile()` throws on a field that is also `redacted()` or `neverPrefilled()`. Without a mark, a flow's listing does not change.
  
  A compiled flow has a new `stateFields` property: each state field, and whether the listing names it.

## 1.1.1

### Patch Changes

- [#264](https://github.com/WaniWani-AI/sdk/pull/264) [`faaa873`](https://github.com/WaniWani-AI/sdk/commit/faaa8730ee3cf77d7b4feb1822abd24d2c91de8a) Thanks [@pancakeInDev](https://github.com/pancakeInDev)! - `withWaniwani` now adds the widget keys of a tool's definition `_meta` (such as `ui.resourceUri`) to the tool result before it records the `tool.called` event. The recorded output so carries the widget address also when `flushAfterToolCall` sends the event at once, as it does for tools that bind their widget on the definition only. Keys the handler already set in the result still win.
  
  The recorded output is now the result as it was when the event was tracked. The request metadata (`waniwani/sessionId`, location) and the signed widget config (`waniwani/widget`) that `withWaniwani` adds for the client no longer reach the events API, also when the event is sent later. `withWaniwani` also stops changing the object that the handler returns: it adds its keys to a copy. The client gets the same keys and values as before.

## 1.1.0

### Minor Changes

- [#257](https://github.com/WaniWani-AI/sdk/pull/257) [`598273a`](https://github.com/WaniWani-AI/sdk/commit/598273ac6d7dc900f91bdf5b90d777e9096baf89) Thanks [@andrewdw](https://github.com/andrewdw)! - `withWaniwani` now reads the personal agents that it trusts, and their keys, from the Waniwani API at `{apiUrl}/api/v2/agent-traffic/personal-agents`. Before, the SDK knew one agent, Muse, and each new agent needed an SDK release.
  
  - A `Poppy-Session` token from an agent in the list is verified with the keys of the list. With those keys, the MCP server makes no request to the agent's host.
  - Muse stays built in. When the list has no keys for Muse, or the API has no list, the SDK gets the Muse keys from Muse, as in 1.0.3.
  - The SDK loads the list only for a call that has a `Poppy-Session` header. It keeps one copy for each API URL for 1 hour, and tries again 1 minute after a failed load. The request sends no API key.
  - A call with a token waits for the list only when no copy has loaded yet, or when the token's agent or key is not in the copy and the last load started more than 1 minute before. The wait is 3 seconds at most.
  - Before the first good load, when the API gives no list (an error, a timeout, or a 404), each call works as in 1.0.3, with no log. After a good load, a failed load keeps the last good copy until a load succeeds.
  - The list can name the source of a call: when no built-in rule names the call, a list agent whose user agent token is in the request's `User-Agent` gives its source. The built-in rules for Claude, ChatGPT and Muse do not change, and this step reads the copy in memory only. A flow call with a token loads the list in the background and does not wait for it.
  
  You do not have to change your code. If your network limits outbound requests, the MCP server must be able to reach your Waniwani API URL.

## 1.0.3

### Patch Changes

- [#255](https://github.com/WaniWani-AI/sdk/pull/255) [`6d5d1fb`](https://github.com/WaniWani-AI/sdk/commit/6d5d1fb5e6726ff85f07737ea3e8c54cea6da807) Thanks [@andrewdw](https://github.com/andrewdw)! - `withWaniwani` now records the calls of a PAP personal agent such as Muse. Before, these `tool.called` events had no session, and the ingest dropped them.
  
  - A call with a `Poppy-Session` header from a known agent gets the session `poppy:<sid>`. The SDK uses the `sid` claim only after it verifies the delegation against the agent's published keys and the Session JWT against the delegated key. It never reads or sends the `sub` claim. A token that does not verify changes nothing, and the tool call continues.
  - Muse gets the source `muse`, from its verified token, its `Muse-PersonalAgent` user agent, or its `Muse` client name.
  - The request headers now come before the `initialize` client name when the SDK finds the source of a call. The client name is the last client that initialized the server process, and that is not always the caller.
  - A flow tool keeps its own session and skips the check. A failed check can never change the state key of a flow, and flow calls never wait for the check, so they change the flow state in the order they arrive.
  - Fix: when a tool is called with the request alone (a tool with no input schema and intent capture off for it, or a handler that calls another tool's handler as `handler(extra)`), the SDK no longer sends the whole request, headers included, as the tracked `input`. The handler gets the same arguments as before, and the event now gets the session and the source.
  
  A call with no `Poppy-Session` header does no new work. You do not have to change your code.

## 1.0.2

### Patch Changes

- [#244](https://github.com/WaniWani-AI/sdk/pull/244) [`0a0dfea`](https://github.com/WaniWani-AI/sdk/commit/0a0dfea397b295442d0b37d3ee2573f5abc27805) Thanks [@Scythe14](https://github.com/Scythe14)! - `useWaniwani` from `@waniwani/sdk/mcp/react/skybridge` is deprecated. It does not build in a kit 2 app: in a kit app, import `useWaniwani` from `@waniwani/kit/web`, with the same options and the same return value. In an app that runs Skybridge itself, the adapter keeps working, and the next major version removes it.

## 1.0.1

### Patch Changes

- [#197](https://github.com/WaniWani-AI/sdk/pull/197) [`8f507cb`](https://github.com/WaniWani-AI/sdk/commit/8f507cb5803399f056bf1b286e66d87f7cbfde72) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - Add `email.verify(address)`: it checks that an address a user typed can receive mail, and returns `valid`, `invalid`, `risky` or `unknown` with a reason. Nothing to change in existing code.

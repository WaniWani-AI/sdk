# @waniwani/sdk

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

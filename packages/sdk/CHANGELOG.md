# @waniwani/sdk

## 1.0.2

### Patch Changes

- [#244](https://github.com/WaniWani-AI/sdk/pull/244) [`0a0dfea`](https://github.com/WaniWani-AI/sdk/commit/0a0dfea397b295442d0b37d3ee2573f5abc27805) Thanks [@Scythe14](https://github.com/Scythe14)! - `useWaniwani` from `@waniwani/sdk/mcp/react/skybridge` is deprecated. It does not build in a kit 2 app: in a kit app, import `useWaniwani` from `@waniwani/kit/web`, with the same options and the same return value. In an app that runs Skybridge itself, the adapter keeps working, and the next major version removes it.

## 1.0.1

### Patch Changes

- [#197](https://github.com/WaniWani-AI/sdk/pull/197) [`8f507cb`](https://github.com/WaniWani-AI/sdk/commit/8f507cb5803399f056bf1b286e66d87f7cbfde72) Thanks [@maximeantoine1997](https://github.com/maximeantoine1997)! - Add `email.verify(address)`: it checks that an address a user typed can receive mail, and returns `valid`, `invalid`, `risky` or `unknown` with a reason. Nothing to change in existing code.

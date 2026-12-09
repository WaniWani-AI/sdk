// `@waniwani/sdk/mcp/react` entry point.
//
// `useWaniwani` — the standalone tracking hook. Host-agnostic: it takes the
// tool-response `_meta` as data, opens no host connection, and reads no
// provider context. Kit widgets use `useWaniwani` from `@waniwani/kit/web`,
// which reads that `_meta` for them.

export type { UseWaniwaniOptions, WaniwaniWidget } from "./hooks/index";
export { useWaniwani } from "./hooks/index";

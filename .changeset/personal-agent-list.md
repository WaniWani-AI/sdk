---
"@waniwani/sdk": minor
---

`withWaniwani` now reads the personal agents that it trusts, and their keys, from the Waniwani API at `{apiUrl}/api/v2/agent-traffic/personal-agents`. Before, the SDK knew one agent, Muse, and each new agent needed an SDK release.

- A `Poppy-Session` token from an agent in the list is verified with the keys of the list. With those keys, the MCP server makes no request to the agent's host.
- Muse stays built in. When the list has no keys for Muse, or the API has no list, the SDK gets the Muse keys from Muse, as in 1.0.3.
- The SDK loads the list only for a call that has a `Poppy-Session` header. It keeps one copy for each API URL for 1 hour, and tries again 1 minute after a failed load. The request sends no API key.
- A call with a token waits for the list only when no copy has loaded yet, or when the token's agent or key is not in the copy and the last load started more than 1 minute before. The wait is 3 seconds at most.
- Before the first good load, when the API gives no list (an error, a timeout, or a 404), each call works as in 1.0.3, with no log. After a good load, a failed load keeps the last good copy until a load succeeds.
- The list can name the source of a call: when no built-in rule names the call, a list agent whose user agent token is in the request's `User-Agent` gives its source. The built-in rules for Claude, ChatGPT and Muse do not change, and this step reads the copy in memory only. A flow call with a token loads the list in the background and does not wait for it.

You do not have to change your code. If your network limits outbound requests, the MCP server must be able to reach your Waniwani API URL.

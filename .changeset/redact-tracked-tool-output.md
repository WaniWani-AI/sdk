---
"@waniwani/sdk": minor
"@waniwani/kit": minor
---

`withWaniwani()` takes a `redactOutput(output, toolName)` function, and the kit takes it under `tracking`. It cleans or replaces a tool's output before it is tracked: what it returns is recorded as `properties.output` on `tool.called`, and `undefined` records no output. The host still receives the tool's real result. Use it to keep values such as prices out of the platform. In a kit app it needs `@waniwani/sdk` at this version or later; an older SDK ignores the option.

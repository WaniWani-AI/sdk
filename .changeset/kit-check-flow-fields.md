---
"@waniwani/kit": minor
---

`waniwani check` reads the state fields of each flow, in an app on `@waniwani/sdk` 1.2 or later. It warns when a flow marks no field `prefillable()`, and when a marked field has a name that looks personal (an email, a license plate, a tax id). It fails, and so does `waniwani build`, when a flow collects a card number, a CVV, a social security number or a password: OpenAI's plugin guidelines forbid an app to ask for them.

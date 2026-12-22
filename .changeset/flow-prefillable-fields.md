---
"@waniwani/sdk": minor
---

`prefillable(schema)` names a flow's state field in the tool listing, so the model can send what the user's first message already says on its first call. Before, the field names reached the model only with the flow's first question or widget. When a computed step came first, the model guessed the names, and a value under a wrong name was lost.

```ts
state: {
  zipCode: prefillable(z.string().describe("US ZIP code of the home")),
  licensePlate: z.string().describe("License plate"), // not listed
}
```

The listing is public and app directory reviewers read it, so a field you do not mark is never in it. Mark the 2 to 4 fields a user often states up front, never a personal identifier or a computed value. `compile()` throws on a field that is also `redacted()` or `neverPrefilled()`. Without a mark, a flow's listing does not change.

A field named `locale` that is `prefillable(z.enum([...]))` is also filled from the locale ChatGPT sends, when the model sends none.

A compiled flow has a new `stateFields` property: each state field, and whether the listing names it.

---
"@waniwani/sdk": minor
---

A flow tool's `stateUpdates` parameter in `tools/list` names every field the conversation may fill, so the model can carry the values from the user's first message on its first call. Before, the field names reached the model only in `fields` on the flow's first question or widget. When a computed step came first, the model guessed names on `start`, and a value under a wrong name was lost.

Each field is an optional property with its type, enum values and description: exactly the fields `fields` lists. Members of a `z.object` group sit under their group. A field marked `neverPrefilled()` is never listed. The call still accepts any key and any value: a value that does not fit its field is dropped, as before, and the call does not fail.

No code change is needed. Snapshot tests of the tool listing change. If a field's name or `.describe()` text must not show in your tool listing (for example in an app directory review), mark it `neverPrefilled()`: the flow then asks it with its own question.

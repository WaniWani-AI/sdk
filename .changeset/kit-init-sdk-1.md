---
"@waniwani/kit": patch
---

`waniwani init` starts a new app on the newest SDK 1.x (`^1.0.2` today). Kit 2.0.0 and 2.0.1 wrote `@waniwani/sdk: ^0.25.0`, one major behind, because init followed npm only inside the major of the kit's peer floor. The floor stays `>=0.25.0`, so an existing app on SDK 0.25 can still take this kit release. A new `scaffoldDependencies` field in the kit's `package.json` names the major a new app starts on.

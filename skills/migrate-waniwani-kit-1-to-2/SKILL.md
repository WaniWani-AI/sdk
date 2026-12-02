---
name: migrate-waniwani-kit-1-to-2
description: "Migrate an app from @waniwani/kit 1.x to 2.x. 2.0 builds and serves the app with the kit's own runtime: tools, widgets, flows and endpoints need no change. Bump the dependency, drop any widget-framework packages the app declared for the kit, and eject again if the repo was ejected. Trigger when the user is on @waniwani/kit 1.x and wants 2.0, or after bumping sees `--host` refuse an option or an ejected repo's build script fail."
metadata:
  author: Waniwani
---

# Migrate `@waniwani/kit` 1 → 2

A self-contained migration for the hop to `2.x`.

**Precondition:** the app is on `@waniwani/kit@1.x`. On 0.x, bump to 1.x first and run `waniwani check`.

## What 2.0 changes

The kit builds, bundles and serves the app itself. The generated project in `.waniwani/` comes from files inside the package, and no template is downloaded. Every tool, widget resource and tool result is the same as on 1.x, so a host sees no change and a deployed widget renders the same.

Nothing under `tools/`, `widgets/`, `flows/`, `api/` or `well-known/` changes. Every export of `@waniwani/kit/web` keeps its name and behavior.

| On 1.x | On 2.x |
| --- | --- |
| `waniwani init --host` with any other value than `vercel`, `container` or `none` | Refused: pick one of the three |
| An ejected repo built with the 1.x eject | Eject again from the app folder: the new tree has its own `dev`, `build` and `start` scripts |

## Steps

1. Set `"@waniwani/kit": "^2.0.0"` in `package.json`.
2. The kit brings everything the build needs. If `package.json` declares `skybridge` or `@skybridge/devtools` (only an app that imported from them directly does), remove both, and in widget code replace:
   - `import { useToolInfo } from "skybridge/web"` and `useToolInfo().responseMetadata` with `import { useToolResponseMetadata } from "@waniwani/kit/web"` and `useToolResponseMetadata()`.
   - `import { useWaniwani } from "@waniwani/sdk/mcp/react/skybridge"` with `import { useWaniwani } from "@waniwani/kit/web"`. Same options, same return value.

   Both old imports still work on 2.x, so this step can wait. They go away in a later major version.
3. Delete `.waniwani/` so the next build starts from the new project files.
4. If the repo was ejected, run `npx @waniwani/kit@2 eject --out <dir>` from the original app folder and replace the ejected tree with the result.
5. Install, then check, build and test:

```bash
bun install
bunx waniwani check && bunx waniwani build
bun run typecheck && bun test
```

A build that passes and a `waniwani dev` session whose widgets render as before mean the migration is done.

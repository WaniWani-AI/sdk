---
"@waniwani/chat": patch
---

`WaniwaniChat` and `ChatEmbed` now join their classes the way `embed.js` does, so a React page renders the same classes as the script tag. The React build used `tailwind-merge`, which dropped a widget class whenever two set the same property. The script kept both and let the stylesheet decide. In composer mode this put the suggestion pills 14px further out on each side in React than on the script tag. React now matches the script there and everywhere else the two differed, including in markdown answers. `tailwind-merge` is no longer bundled.

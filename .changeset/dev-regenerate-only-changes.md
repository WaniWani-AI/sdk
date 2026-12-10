---
"@waniwani/kit": patch
---

`waniwani dev` keeps hot reload when you edit a widget. Each save used to rewrite every file in `.waniwani/`, which restarted the dev server and made the widget frame reload itself. In a host that writes the widget into its frame, such as the platform playground in Local mode, the widget then went blank until the next tool call. A save now rewrites only the files it changed, so a widget edit updates the widget in place. Editing a tool or flow still restarts the server, as before. Nothing to change in your app.

---
"@waniwani/chat": minor
---

embed.js is 81 KB smaller gzipped (250 KB to 169 KB). The markdown renderer moved to a second file, `dist/embed-markdown.js`, that embed.js loads from its own folder on the visitor's first move toward the chat: a click, a focus or a key press in the chat, or a call to `open()`, `toggle()`, `focus()` or `sendMessage()`. A visitor who never touches the chat never downloads it. Until it arrives, a message shows as plain text with its line breaks kept. The script tag and the React component need no change. If you serve embed.js yourself, copy `dist/embed-markdown.js` into the same folder as embed.js, under the same name: without it, replies stay in plain text.

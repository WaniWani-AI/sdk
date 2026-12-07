// `react` in embed-markdown.js: the React that embed.js runs, so the page has
// one React and the renderer's hooks run against it (see markdown-bridge.ts).
module.exports = require("../markdown-bridge.ts").readMarkdownBridge().react;

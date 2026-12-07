// `react/jsx-runtime` in embed-markdown.js, taken from embed.js like `react`.
module.exports =
	require("../markdown-bridge.ts").readMarkdownBridge().jsxRuntime;

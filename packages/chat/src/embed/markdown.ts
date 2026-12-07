// Entry of embed-markdown.js: the markdown renderer that embed.js loads when
// a reply needs it (markdown-loader.ts). Its `react` imports resolve to the
// React of embed.js through the bridge (shims/bridge-react.cjs).

import { Streamdown } from "streamdown";
import { readMarkdownBridge } from "./markdown-bridge";

readMarkdownBridge().register({ Streamdown });

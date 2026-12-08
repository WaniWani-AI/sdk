// First, so `.env` is in `process.env` before any app module runs: a flow that
// compiles at module scope reads `WANIWANI_API_KEY` there. It sets only the
// variables the environment does not already define.
import "dotenv/config";
import { serve } from "@waniwani/kit/server";
import { app, registerApp } from "./waniwani.js";

// The server, the `search` tool, tracking and `/mcp` come from the kit;
// `waniwani.ts` adds the app's tools, widgets, flows and endpoints. `dir` is
// this file's folder once compiled, where the build puts the widget bundles.
export default await serve(app, registerApp, { dir: import.meta.dirname });

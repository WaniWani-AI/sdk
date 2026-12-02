import { serve } from "@waniwani/kit/server";
import { app, registerApp } from "./waniwani.js";

// The server, the `search` tool, tracking and `/mcp` come from the kit;
// `waniwani.ts` adds the app's tools, widgets, flows and endpoints.
export default await serve(app, registerApp);

import { handleRequest } from "./handler.js";

/**
 * Serves the sandbox host on this machine, for a dashboard running locally.
 * `PORT` picks the port (default 3999). Set `MCP_SANDBOX_FRAME_ANCESTORS` to
 * the local dashboard origin, for example `http://localhost:3000`, or the
 * browser refuses to frame the proxy page.
 */
const port = Number(process.env.PORT ?? 3999);

Bun.serve({ port, fetch: handleRequest });

console.log(`mcp-sandbox listening on http://localhost:${port}`);

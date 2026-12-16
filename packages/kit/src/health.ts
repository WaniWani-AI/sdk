/**
 * `GET /health`: a plain 200 for a load balancer or a container orchestrator,
 * which probes a path over HTTP and cannot speak MCP. It says the process
 * accepts requests and checks nothing behind it, so an outage in a service the
 * app calls does not make the orchestrator restart every container.
 */

import type { RequestHandler } from "express";

export const healthHandler: RequestHandler = (_req, res) => {
	res.set("Cache-Control", "no-store").json({ status: "ok" });
};

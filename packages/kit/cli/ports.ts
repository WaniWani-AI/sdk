/**
 * The port `dev` and `start` serve on: the platform link's, then `PORT` (from
 * the shell or the app's `.env`, which the CLI loads first), and otherwise none,
 * so the caller takes the first free port from 3000. A `PORT` that is not a
 * port is ignored with a warning.
 */

import { createServer } from "node:net";

export type RequestedPort = { port?: number; warning?: string };

export function requestedPort(
	linkPort: number | undefined,
	env: Record<string, string | undefined>,
): RequestedPort {
	if (linkPort !== undefined && linkPort > 0) return { port: linkPort };
	const raw = env.PORT;
	if (!raw) return {};
	const parsed = Number(raw);
	if (Number.isInteger(parsed) && parsed > 0) return { port: parsed };
	return { warning: `Invalid PORT="${raw}", ignoring and using default` };
}

/** Whether `port` is free on this machine. */
export function portFree(port: number): Promise<boolean> {
	return new Promise((done) => {
		const probe = createServer();
		probe.once("error", () => done(false));
		probe.once("listening", () => probe.close(() => done(true)));
		probe.listen(port);
	});
}

/** The first free port from `start`. */
export async function firstFreePort(start = 3000): Promise<number> {
	let port = start;
	while (!(await portFree(port))) port++;
	return port;
}

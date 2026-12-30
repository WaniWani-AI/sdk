/**
 * The tab's session data, in one sessionStorage key, `waniwani-session`. It
 * lasts as long as the tab: a reload keeps it, a new tab starts empty.
 *
 * - `agent`: the session id that keys a browsing agent's flow state (WebMCP)
 */

import { hasConsent, onConsentChange } from "@waniwani/core/shared/consent";

export const TAB_SESSION_KEY = "waniwani-session";

export type TabSession = {
	agent?: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Throws when sessionStorage is unavailable; callers decide the fallback. */
export function readTabSession(): TabSession {
	const parsed: unknown = JSON.parse(
		sessionStorage.getItem(TAB_SESSION_KEY) ?? "null",
	);
	if (!isRecord(parsed)) {
		return {};
	}
	return typeof parsed.agent === "string" ? { agent: parsed.agent } : {};
}

/** Writes the whole object, or removes the key when nothing is left in it. */
export function writeTabSession(session: TabSession): void {
	if (session.agent) {
		sessionStorage.setItem(
			TAB_SESSION_KEY,
			JSON.stringify({ agent: session.agent }),
		);
	} else {
		sessionStorage.removeItem(TAB_SESSION_KEY);
	}
}

/** The agent session this page used, kept in memory so it outlives a consent change. */
let agent: string | undefined;

onConsentChange((consent) => {
	if (consent === "denied") {
		sessionStorage.removeItem(TAB_SESSION_KEY);
	} else if (consent === "granted" && agent) {
		writeTabSession({ agent });
	}
});

function newAgentSessionId(): string {
	try {
		return crypto.randomUUID();
	} catch {
		return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
	}
}

/**
 * Keys the flow engine's state for a browsing agent. Tab-scoped on purpose: a
 * value that outlives the tab resumes a flow abandoned days ago in the middle
 * of the question it was abandoned on, and one that changes between calls
 * restarts every flow. Without consent, or with storage blocked, it lasts for
 * the page load instead.
 */
export function agentSessionId(): string {
	if (hasConsent()) {
		try {
			const session = readTabSession();
			if (session.agent) {
				agent = session.agent;
			} else {
				agent ??= newAgentSessionId();
				writeTabSession({ ...session, agent });
			}
			return agent;
		} catch {
			// Storage blocked: fall through to the id in memory.
		}
	}
	agent ??= newAgentSessionId();
	return agent;
}

/** Test-only: back to the state of a fresh page. */
export function __resetAgentSession(): void {
	agent = undefined;
}

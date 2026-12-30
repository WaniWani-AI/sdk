/**
 * The visitor's answer to the host site's consent banner.
 *
 * - `granted` (default): the chat uses browser storage and sends its own
 *   measurement events.
 * - `pending`: no answer yet. Ids live in memory, storage is not touched and
 *   `page.viewed` is held.
 * - `denied`: as `pending`, but what the chat stored is deleted and the held
 *   `page.viewed` is dropped.
 *
 * The chat answers messages in every state. The state is module-level, so
 * every surface in one bundle follows the same answer.
 */
export type Consent = "granted" | "pending" | "denied";

export type ConsentListener = (consent: Consent, previous: Consent) => void;

let current: Consent = "granted";
let setByPage = false;
const listeners = new Set<ConsentListener>();

function isConsent(value: unknown): value is Consent {
	return value === "granted" || value === "pending" || value === "denied";
}

/** Reads a starting state. A value the chat does not know is `pending`, so a typo never stores anything. */
export function parseConsent(value: unknown): Consent {
	return isConsent(value) ? value : "pending";
}

export function getConsent(): Consent {
	return current;
}

export function hasConsent(): boolean {
	return current === "granted";
}

function apply(next: Consent): void {
	const previous = current;
	// `denied` runs again when repeated: another tab can have stored something since.
	if (next === previous && next !== "denied") {
		return;
	}
	current = next;
	for (const listener of [...listeners]) {
		try {
			listener(next, previous);
		} catch {
			// One failing listener must not stop the others.
		}
	}
}

/** The state from the script tag or `init()`. Ignored once the page called {@link setConsent}. */
export function setStartingConsent(next: Consent): void {
	if (!setByPage) {
		apply(next);
	}
}

/**
 * Changes the consent state and returns the one in force. A value it does not
 * know is ignored. Works before the chat starts, and then replaces its
 * starting state.
 */
export function setConsent(next: Consent): Consent {
	if (isConsent(next)) {
		setByPage = true;
		apply(next);
	}
	return current;
}

/** Returns the unsubscribe function. */
export function onConsentChange(listener: ConsentListener): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/**
 * Runs `run` now when consent is granted, or once it is granted while
 * `pending`. `denied` drops it. Returns a function that cancels a held run.
 */
export function whenGranted(run: () => void): () => void {
	if (current === "granted") {
		run();
	}
	if (current !== "pending") {
		return () => {};
	}
	const stop = onConsentChange((consent) => {
		if (consent === "pending") {
			return;
		}
		stop();
		if (consent === "granted") {
			run();
		}
	});
	return stop;
}

/** Test-only: back to the state of a fresh page. Listeners stay. */
export function __resetConsent(): void {
	apply("granted");
	setByPage = false;
}

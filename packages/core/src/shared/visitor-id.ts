/**
 * The persistent, per-origin id for an anonymous visitor.
 *
 * Kept in `shared/` because more than one browser surface needs the same value
 * out of the same storage key. The chat sends it on every request; the WebMCP
 * bridge sends it on every tool call a browsing agent makes. A flow started in
 * one and continued in the other is the same person only if both read this.
 *
 * Deliberately separate from any session id. This value survives tab closes and
 * days off, which is what makes it identity — and exactly what makes it wrong
 * as a key for conversational state. See {@link getOrCreateVisitorId}.
 */

import { hasConsent, onConsentChange } from "./consent";

const VISITOR_ID_KEY = "waniwani-visitor-id";

/**
 * The longest anything the chat keeps in the browser lives: 13 months, the
 * CNIL ceiling for a tracker. Counted from when the value was created or set,
 * never renewed by a visit.
 */
export const STORAGE_MAX_AGE_MS = 395 * 24 * 60 * 60 * 1000;

/**
 * `customer`: the host page set the id through `visitorId` or `setVisitorId`.
 * `generated`: the chat minted it.
 */
export type VisitorIdSource = "customer" | "generated";

/**
 * What the key holds: the id, the time it was created or set, and where it
 * came from. The source lives in the same value as the id, so the two are
 * written, replaced and expired together. A value with no source was written
 * before the source existed and reads as `generated`.
 */
interface StoredVisitorId {
	id: string;
	createdAt: number;
	source?: VisitorIdSource;
}

/**
 * Read the stored id. A plain-string value with no creation time counts as
 * created at this read and is rewritten with one, so its 13 months start
 * here. An expired id reads as none.
 */
function readStored(now: number): StoredVisitorId | null {
	const raw = localStorage.getItem(VISITOR_ID_KEY);
	if (!raw) {
		return null;
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		parsed = undefined;
	}
	if (
		typeof parsed === "object" &&
		parsed !== null &&
		typeof (parsed as StoredVisitorId).id === "string" &&
		(parsed as StoredVisitorId).id &&
		typeof (parsed as StoredVisitorId).createdAt === "number"
	) {
		const stored = parsed as StoredVisitorId;
		if (now - stored.createdAt >= STORAGE_MAX_AGE_MS) {
			localStorage.removeItem(VISITOR_ID_KEY);
			return null;
		}
		return stored;
	}
	const legacy: StoredVisitorId = { id: raw, createdAt: now };
	try {
		localStorage.setItem(VISITOR_ID_KEY, JSON.stringify(legacy));
	} catch {
		// Keep the plain-string id for this load even if the rewrite fails.
	}
	return legacy;
}

function writeStored(id: string, now: number, source: VisitorIdSource): void {
	const value: StoredVisitorId = { id, createdAt: now, source };
	localStorage.setItem(VISITOR_ID_KEY, JSON.stringify(value));
}

/** The last id the page set. Outlives a refusal, so a later grant on the same page uses it again. */
let pageSetId: string | null = null;

/** The id in use while consent is not granted. Never stored, so a reload starts a new one. */
let unsaved: { id: string; source: VisitorIdSource } | null = null;

onConsentChange((consent, previous) => {
	if (consent === "granted") {
		saveUnsaved();
	} else if (consent === "denied") {
		if (previous !== "denied") {
			unsaved = null;
		}
		localStorage.removeItem(VISITOR_ID_KEY);
	}
});

/** Test-only: forget the id the page set. */
export function __resetPageVisitorId(): void {
	pageSetId = null;
}

/** On grant: an id the page set wins, then one an earlier visit stored, then the one in memory. */
function saveUnsaved(): void {
	const visitor = unsaved;
	unsaved = null;
	const now = Date.now();
	if (pageSetId) {
		writeStored(pageSetId, now, "customer");
	} else if (visitor && !readStored(now)) {
		writeStored(visitor.id, now, visitor.source);
	}
}

/**
 * A random opaque id, generated synchronously. Prefers `crypto.randomUUID`
 * and falls back to a `crypto.getRandomValues` UUIDv4 when it is missing
 * (older browsers), and finally to a non-crypto random string when the Web
 * Crypto API is entirely unavailable (e.g. a non-secure context). The value
 * is opaque, so any of these is a valid visitor id.
 */
function randomId(): string {
	try {
		if (typeof crypto !== "undefined") {
			if (typeof crypto.randomUUID === "function") {
				return crypto.randomUUID();
			}
			if (typeof crypto.getRandomValues === "function") {
				const bytes = crypto.getRandomValues(new Uint8Array(16));
				// RFC 4122 v4 layout
				bytes[6] = (bytes[6] & 0x0f) | 0x40;
				bytes[8] = (bytes[8] & 0x3f) | 0x80;
				const hex = Array.from(bytes, (b) =>
					b.toString(16).padStart(2, "0"),
				).join("");
				return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
			}
		}
	} catch {
		// Fall through to the non-crypto path below.
	}
	return `v-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Synchronously return a stable, persisted visitor id, creating one on first
 * call. An id older than {@link STORAGE_MAX_AGE_MS} is replaced by a new
 * one. Runs with no async work and no `crypto.subtle` dependency, so it never
 * races an in-flight promise and never fails on a non-secure context — callers
 * can rely on a visitor id being present on the very first event or request.
 *
 * Until consent is granted (see `shared/consent.ts`) the id lives in memory and
 * storage is neither read nor written.
 *
 * Not a session id, and not usable as one. This value is stable across days, so
 * keying conversational state on it resumes a flow abandoned last week in the
 * middle of the question it was abandoned on. Pair it with a tab-scoped session
 * id and send both.
 */
export function getOrCreateVisitorId(): string {
	return getOrCreateVisitor().id;
}

/**
 * The visitor id of {@link getOrCreateVisitorId} with where it came from, out
 * of one read of storage. The server needs the source to tell a host analytics
 * id (a PostHog distinct id, an Amplitude device id) from one the chat minted,
 * because both can be random UUIDs. Anything that is not a stored `customer`
 * reads as `generated`: an id stored before the source existed, an expired id,
 * and a browser that blocks storage. A host that sets its own id writes
 * `customer` again on the next page load.
 *
 * A request that carries both takes them from here: two separate reads can
 * straddle a write from another tab, and then send the id of one record with
 * the source of the other.
 */
export function getOrCreateVisitor(): { id: string; source: VisitorIdSource } {
	if (!hasConsent()) {
		unsaved ??= { id: randomId(), source: "generated" };
		return unsaved;
	}

	const now = Date.now();
	try {
		const stored = readStored(now);
		if (stored) {
			return {
				id: stored.id,
				source: stored.source === "customer" ? "customer" : "generated",
			};
		}
	} catch {
		// localStorage unavailable (private browsing, security policy) — fall
		// through and mint a fresh id. It won't persist, but the request/event
		// still carries a visitor id for this page load.
	}

	const id = randomId();

	try {
		writeStored(id, now, "generated");
	} catch {
		// Ignore storage failures.
	}

	return { id, source: "generated" };
}

/**
 * Override the persisted visitor id with a caller-supplied one — typically the
 * distinct id the host site already tracks in PostHog, Amplitude, Segment, etc.
 * The value is stored under the same key as the auto-generated id, with a new
 * creation time (its 13 months start when it is set), so it
 * becomes the single source of truth every later read
 * (`getOrCreateVisitorId`, `collectVisitorContext`) returns, and it is what the
 * chat sends to the server on every request. That threads it through to MCP
 * tools/flows as `context.waniwani.visitorId`, so server code can forward the
 * same id back to the analytics tool it came from.
 *
 * A blank / whitespace-only id is ignored: it returns the current id unchanged
 * so a not-yet-ready analytics id (e.g. before PostHog has bootstrapped) can
 * never wipe a good one. Returns the effective id.
 */
export function setVisitorId(id: string): string {
	const trimmed = typeof id === "string" ? id.trim() : "";
	if (!trimmed) {
		return getOrCreateVisitorId();
	}

	pageSetId = trimmed;
	if (!hasConsent()) {
		unsaved = { id: trimmed, source: "customer" };
		return trimmed;
	}

	try {
		writeStored(trimmed, Date.now(), "customer");
	} catch {
		// Storage unavailable (private mode / non-secure context). The value
		// can't persist here — consistent with getOrCreateVisitorId, which also
		// re-mints each call in this mode. Pass the id via config in that case.
	}

	return trimmed;
}

/**
 * A visitor id to apply, or a resolver that produces one. The resolver may be
 * sync (`() => posthog.get_distinct_id()`) or async
 * (`async () => (await sdk.ready()).id`), for analytics SDKs whose id is only
 * available after they bootstrap.
 */
export type VisitorIdInput =
	| string
	| (() => string | undefined | null | Promise<string | undefined | null>);

function isThenable(value: unknown): value is Promise<unknown> {
	return (
		value != null && typeof (value as { then?: unknown }).then === "function"
	);
}

/**
 * Resolve a {@link VisitorIdInput} and persist the result via
 * {@link setVisitorId}. A literal or sync resolver applies immediately; an
 * async resolver applies once it settles. A blank / null result, a throwing
 * resolver, and a rejected promise are all ignored so the current id is never
 * wiped. Returns a cancel function: call it (e.g. from a React effect cleanup)
 * to drop a late async result after unmount or a prop change.
 */
export function applyVisitorId(input: VisitorIdInput | undefined): () => void {
	let cancelled = false;
	const cancel = () => {
		cancelled = true;
	};
	if (input == null) {
		return cancel;
	}

	let value: string | undefined | null | Promise<string | undefined | null>;
	try {
		value = typeof input === "function" ? input() : input;
	} catch {
		// A throwing resolver must never break the chat — keep the current id.
		return cancel;
	}

	if (isThenable(value)) {
		value.then(
			(resolved) => {
				if (!cancelled) {
					setVisitorId((resolved as string | undefined | null) ?? "");
				}
			},
			() => {
				// Rejected resolver — keep the current id.
			},
		);
	} else {
		setVisitorId(value ?? "");
	}

	return cancel;
}

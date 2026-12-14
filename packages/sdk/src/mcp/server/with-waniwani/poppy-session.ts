/**
 * The `Poppy-Session` header of the Personal Agent Protocol (PAP 1.0, section
 * 5): a Session JWT that a personal agent signs with a delegated key, and a
 * delegation (`poppy_dlg`) that a key from the agent's `jwks_uri` signs. The
 * SDK reads only `iss` and `sid`, for analytics, and only after both
 * signatures verify. It never reads `sub`, the PAP User ID.
 *
 * ponytail: the SDK does not check `aud`, `htm`, `htu`, `jti` or the `kid`
 * thumbprint. `aud` is the Company identifier, which an MCP server does not
 * know without new config. The others stop a replay, and a replayed token
 * can only add a call to a real session for about 90 seconds. Add them if the
 * session ever gates access.
 */

/**
 * Personal agents whose sessions the SDK trusts, by `client_id` (the JWT
 * `iss`), and the source each gives. ponytail: only a listed agent is
 * verified, so a caller can never make the server fetch a URL of its choice.
 * Add a line for each new agent.
 */
const KNOWN_AGENTS = new Map([["https://muse.ai/poppy/agent.json", "muse"]]);

const SKEW_SECONDS = 30;
const IAT_WINDOW_SECONDS = 60 + SKEW_SECONDS;
const MAX_DELEGATION_SECONDS = 24 * 60 * 60;
/** PAP 8.2: the Conversation ID character set. */
const SID = /^[A-Za-z0-9_-]{1,256}$/;
const FETCH_TIMEOUT_MS = 3_000;
const KEY_TTL_MS = 60 * 60 * 1000;
const FAILED_KEY_TTL_MS = 60 * 1000;

type Jwk = JsonWebKey & { kid?: string };
type Jwt = {
	header: Record<string, unknown>;
	payload: Record<string, unknown>;
	signed: Uint8Array<ArrayBuffer>;
	signature: Uint8Array<ArrayBuffer>;
};

export type PoppySession = { sessionId: string; source: string };

class PoppyRefusal extends Error {}

/** A public key that may verify `alg` signatures. */
function isVerifyKey(key: unknown, alg: "ES256" | "PS384"): key is Jwk {
	if (key === null || typeof key !== "object" || "d" in key) {
		return false;
	}
	const jwk = key as Jwk;
	if (
		(jwk.use !== undefined && jwk.use !== "sig") ||
		(jwk.alg !== undefined && jwk.alg !== alg) ||
		(jwk.key_ops !== undefined &&
			!(Array.isArray(jwk.key_ops) && jwk.key_ops.includes("verify")))
	) {
		return false;
	}
	return alg === "ES256"
		? jwk.kty === "EC" &&
				jwk.crv === "P-256" &&
				typeof jwk.x === "string" &&
				typeof jwk.y === "string"
		: jwk.kty === "RSA" &&
				typeof jwk.n === "string" &&
				typeof jwk.e === "string";
}

function base64url(value: string): Uint8Array<ArrayBuffer> {
	const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
	return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

function decodeJwt(token: string): Jwt {
	const [header, payload, signature, extra] = token.split(".");
	if (!header || !payload || !signature || extra !== undefined) {
		throw new PoppyRefusal("it is not a compact JWT");
	}
	try {
		const json = (part: string) =>
			JSON.parse(new TextDecoder().decode(base64url(part)));
		return {
			header: json(header),
			payload: json(payload),
			signed: new TextEncoder().encode(`${header}.${payload}`),
			signature: base64url(signature),
		};
	} catch {
		// A parse error can quote the payload, and the payload holds `sub`.
		throw new PoppyRefusal("it is not a JWT");
	}
}

function checkValidity({ exp, nbf }: Jwt["payload"], now: number): void {
	if (
		exp !== undefined &&
		(typeof exp !== "number" || exp + SKEW_SECONDS < now)
	) {
		throw new PoppyRefusal("the JWT has expired or has an invalid exp");
	}
	if (
		nbf !== undefined &&
		(typeof nbf !== "number" || nbf - SKEW_SECONDS > now)
	) {
		throw new PoppyRefusal("the JWT is not yet valid or has an invalid nbf");
	}
}

/** ES256 or PS384 (PAP 5.2), with only the public members of the key. */
async function verifySignature(
	jwt: Jwt,
	jwk: Jwk,
	alg: unknown,
): Promise<boolean> {
	const { subtle } = globalThis.crypto;
	if (alg === "ES256") {
		const key = await subtle.importKey(
			"jwk",
			{ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y },
			{ name: "ECDSA", namedCurve: "P-256" },
			false,
			["verify"],
		);
		return subtle.verify(
			{ name: "ECDSA", hash: "SHA-256" },
			key,
			jwt.signature,
			jwt.signed,
		);
	}
	if (alg === "PS384") {
		const key = await subtle.importKey(
			"jwk",
			{ kty: jwk.kty, n: jwk.n, e: jwk.e },
			{ name: "RSA-PSS", hash: "SHA-384" },
			false,
			["verify"],
		);
		return subtle.verify(
			{ name: "RSA-PSS", saltLength: 48 },
			key,
			jwt.signature,
			jwt.signed,
		);
	}
	throw new PoppyRefusal("the signing algorithm is not allowed");
}

async function getJson(
	url: string,
	signal: AbortSignal,
): Promise<Record<string, unknown>> {
	const response = await fetch(url, {
		redirect: "manual",
		signal,
		headers: { accept: "application/json" },
	});
	if (!response.ok) {
		throw new PoppyRefusal(
			`the agent metadata or key request answered ${response.status}`,
		);
	}
	return response.json();
}

/** PAP 4.1: the client metadata at `client_id` names the key set. */
async function fetchAgentKeys(issuer: string): Promise<Jwk[]> {
	const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
	const metadata = await getJson(issuer, signal);
	if (metadata.client_id !== issuer || typeof metadata.jwks_uri !== "string") {
		throw new PoppyRefusal(
			"the client metadata does not name its issuer and keys",
		);
	}
	const jwks = new URL(metadata.jwks_uri);
	const host = new URL(issuer).hostname;
	if (
		jwks.protocol !== "https:" ||
		(jwks.hostname !== host && !jwks.hostname.endsWith(`.${host}`))
	) {
		throw new PoppyRefusal("the key set URL is not trusted");
	}
	const { keys } = await getJson(jwks.href, signal);
	const usable = (Array.isArray(keys) ? keys : []).filter(
		(key) =>
			typeof key?.kid === "string" &&
			key.kid.length > 0 &&
			(isVerifyKey(key, "ES256") || isVerifyKey(key, "PS384")),
	);
	if (usable.length === 0) {
		throw new PoppyRefusal("the key set has no usable signing keys");
	}
	return usable;
}

// ponytail: one cache per process. A rotated agent key fails until the entry
// expires (1 hour); refetch on an unknown `kid` if agents rotate often.
const keyCache = new Map<string, { expires: number; keys: Promise<Jwk[]> }>();

/**
 * Empty the key cache. Test-only.
 *
 * @internal
 */
export function resetKeyCache(): void {
	keyCache.clear();
}

function agentKeys(issuer: string): Promise<Jwk[]> {
	const cached = keyCache.get(issuer);
	if (cached && cached.expires > Date.now()) {
		return cached.keys;
	}
	const entry = {
		expires: Date.now() + KEY_TTL_MS,
		keys: fetchAgentKeys(issuer),
	};
	// A failed fetch is retried after a minute, not on every call.
	entry.keys.catch(() => {
		entry.expires = Date.now() + FAILED_KEY_TTL_MS;
	});
	keyCache.set(issuer, entry);
	return entry.keys;
}

async function verify(token: string): Promise<PoppySession | undefined> {
	const session = decodeJwt(token);
	const issuer = session.payload.iss;
	const source = typeof issuer === "string" && KNOWN_AGENTS.get(issuer);
	if (!source) {
		return undefined;
	}
	if (
		session.header.typ !== "poppy-session+jwt" ||
		session.header.alg !== "ES256"
	) {
		throw new PoppyRefusal(
			"the Session JWT is not a poppy-session+jwt with ES256",
		);
	}
	if (typeof session.header.poppy_dlg !== "string") {
		throw new PoppyRefusal("there is no delegation in poppy_dlg");
	}

	// PAP 5.2: the agent's key signs the delegation, for at most 24 hours.
	const delegation = decodeJwt(session.header.poppy_dlg);
	const { alg, kid } = delegation.header;
	const { iss, iat, exp, cnf } = delegation.payload;
	const now = Date.now() / 1000;
	if (delegation.header.typ !== "poppy-delegation+jwt" || iss !== issuer) {
		throw new PoppyRefusal(
			"the delegation is not a delegation from the issuer",
		);
	}
	if ((alg !== "ES256" && alg !== "PS384") || typeof kid !== "string" || !kid) {
		throw new PoppyRefusal("the delegation has an invalid alg or kid");
	}
	if (
		typeof iat !== "number" ||
		typeof exp !== "number" ||
		iat > now + SKEW_SECONDS ||
		exp < iat ||
		exp - iat > MAX_DELEGATION_SECONDS
	) {
		throw new PoppyRefusal("the delegation has an invalid lifetime");
	}
	checkValidity(delegation.payload, now);
	checkValidity(session.payload, now);
	const agentKey = (await agentKeys(issuer)).find(
		(key) => key.kid === kid && isVerifyKey(key, alg),
	);
	if (!agentKey || !(await verifySignature(delegation, agentKey, alg))) {
		throw new PoppyRefusal("the delegation signature does not verify");
	}

	// The delegated key in `cnf.jwk` signs the Session JWT.
	const delegatedKey = (cnf as { jwk?: Jwk } | undefined)?.jwk;
	if (!isVerifyKey(delegatedKey, "ES256")) {
		throw new PoppyRefusal("the delegated key is not a public P-256 key");
	}
	if (!(await verifySignature(session, delegatedKey, "ES256"))) {
		throw new PoppyRefusal("the Session JWT signature does not verify");
	}
	const { sid, iat: issuedAt } = session.payload;
	if (
		typeof issuedAt !== "number" ||
		Math.abs(now - issuedAt) > IAT_WINDOW_SECONDS
	) {
		throw new PoppyRefusal("iat is outside the acceptance window");
	}
	if (typeof sid !== "string" || !SID.test(sid)) {
		throw new PoppyRefusal("sid is not 1 to 256 URL-safe characters");
	}
	return { sessionId: `poppy:${sid}`, source };
}

/**
 * The session and source of a `Poppy-Session` value from a known personal
 * agent, or `undefined`. Never throws: tracking is best effort, so a token
 * that does not verify leaves the call as it would be without one.
 */
export async function verifyPoppySession(
	token: string,
): Promise<PoppySession | undefined> {
	try {
		return await verify(token);
	} catch (error) {
		const reason =
			error instanceof PoppyRefusal ? error.message : "verification failed";
		console.warn(`[waniwani] Poppy-Session not verified: ${reason}`);
		return undefined;
	}
}

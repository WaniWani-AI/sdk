/**
 * The `Poppy-Session` header of the Personal Agent Protocol (PAP 1.0, section
 * 5): a Session JWT that a personal agent signs with a delegated key, and a
 * delegation (`poppy_dlg`) that a key of the agent signs. The SDK reads only
 * `iss` and `sid`, for analytics, and only after both signatures verify. It
 * never reads `sub`, the PAP User ID.
 *
 * The agents that the SDK trusts, and their keys, come from the agent list of
 * the Waniwani API, then from the built-in list. So a new agent needs an app
 * change, not an SDK release, and with keys from the list an MCP server makes
 * no request to the agent's host.
 *
 * ponytail: the SDK does not check `aud`, `htm`, `htu`, `jti` or the `kid`
 * thumbprint. `aud` is the Company identifier, which an MCP server does not
 * know without new config. The others stop a replay, and a replayed token
 * can only add a call to a real session for about 90 seconds. Add them if the
 * session ever gates access.
 */

/**
 * The built-in list: personal agents whose sessions the SDK trusts with no
 * agent list, by `client_id` (the JWT `iss`), and the source each gives. Only
 * a built-in agent gets its keys from its own host, so a caller can never make
 * the server fetch a URL of its choice. A new agent goes in the app's agent
 * list, not here.
 */
const KNOWN_AGENTS = new Map([["https://muse.ai/poppy/agent.json", "muse"]]);

const SKEW_SECONDS = 30;
const IAT_WINDOW_SECONDS = 60 + SKEW_SECONDS;
const MAX_DELEGATION_SECONDS = 24 * 60 * 60;
/** PAP 8.2: the Conversation ID character set. */
const SID = /^[A-Za-z0-9_-]{1,256}$/;
const FETCH_TIMEOUT_MS = 3_000;
/** How long the agent keys and the agent list stay good. */
const CACHE_TTL_MS = 60 * 60 * 1000;
/** The wait before a failed fetch or load is tried again. */
const RETRY_MS = 60 * 1000;
const AGENT_LIST_PATH = "/api/v2/agent-traffic/personal-agents";
const SOURCE_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
const PRIVATE_KEY_MEMBERS = ["d", "p", "q", "dp", "dq", "qi", "oth"];

type Jwk = JsonWebKey & { kid?: string };
type Jwt = {
	header: Record<string, unknown>;
	payload: Record<string, unknown>;
	signed: Uint8Array<ArrayBuffer>;
	signature: Uint8Array<ArrayBuffer>;
};

export type PoppySession = { sessionId: string; source: string };

/** An entry of the agent list. */
type ListedAgent = { source: string; userAgentTokens: string[]; keys: Jwk[] };

class PoppyRefusal extends Error {}

/** A public key that may verify `alg` signatures. */
function isVerifyKey(key: unknown, alg: "ES256" | "PS384"): key is Jwk {
	if (
		key === null ||
		typeof key !== "object" ||
		PRIVATE_KEY_MEMBERS.some((member) => member in key)
	) {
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

/** A key that can verify a delegation: ES256 or PS384, with a `kid`. */
function isAgentKey(key: unknown): key is Jwk {
	return (
		typeof (key as Jwk | null)?.kid === "string" &&
		(key as Jwk).kid !== "" &&
		(isVerifyKey(key, "ES256") || isVerifyKey(key, "PS384"))
	);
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

/**
 * The `kid` of the delegation, read before any check, so that one list lookup
 * has the issuer and the `kid`. Never throws.
 */
function peekDelegationKid(header: unknown): string | undefined {
	try {
		if (
			header === null ||
			typeof header !== "object" ||
			!("poppy_dlg" in header) ||
			typeof header.poppy_dlg !== "string"
		) {
			return undefined;
		}
		const { kid } = decodeJwt(header.poppy_dlg).header;
		return typeof kid === "string" ? kid : undefined;
	} catch {
		return undefined;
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
function importVerifyKey(jwk: Jwk, alg: "ES256" | "PS384"): Promise<CryptoKey> {
	const { subtle } = globalThis.crypto;
	if (alg === "ES256") {
		return subtle.importKey(
			"jwk",
			{ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y },
			{ name: "ECDSA", namedCurve: "P-256" },
			false,
			["verify"],
		);
	}
	return subtle.importKey(
		"jwk",
		{ kty: jwk.kty, n: jwk.n, e: jwk.e },
		{ name: "RSA-PSS", hash: "SHA-384" },
		false,
		["verify"],
	);
}

async function verifySignature(
	jwt: Jwt,
	jwk: Jwk,
	alg: unknown,
): Promise<boolean> {
	if (alg !== "ES256" && alg !== "PS384") {
		throw new PoppyRefusal("the signing algorithm is not allowed");
	}
	const key = await importVerifyKey(jwk, alg);
	return globalThis.crypto.subtle.verify(
		alg === "ES256"
			? { name: "ECDSA", hash: "SHA-256" }
			: { name: "RSA-PSS", saltLength: 48 },
		key,
		jwt.signature,
		jwt.signed,
	);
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
	const usable = (Array.isArray(keys) ? keys : []).filter(isAgentKey);
	if (usable.length === 0) {
		throw new PoppyRefusal("the key set has no usable signing keys");
	}
	return usable;
}

// ponytail: one cache per process. A rotated agent key fails until the entry
// expires (1 hour); refetch on an unknown `kid` if agents rotate often.
const keyCache = new Map<string, { expires: number; keys: Promise<Jwk[]> }>();

/**
 * Empty the key cache and the agent lists. Test-only.
 *
 * @internal
 */
export function resetPoppyCaches(): void {
	keyCache.clear();
	agentLists.clear();
}

function agentKeys(issuer: string): Promise<Jwk[]> {
	const cached = keyCache.get(issuer);
	if (cached && cached.expires > Date.now()) {
		return cached.keys;
	}
	const entry = {
		expires: Date.now() + CACHE_TTL_MS,
		keys: fetchAgentKeys(issuer),
	};
	// A failed fetch is retried after a minute, not on every call.
	entry.keys.catch(() => {
		entry.expires = Date.now() + RETRY_MS;
	});
	keyCache.set(issuer, entry);
	return entry.keys;
}

async function isUsableListKey(key: unknown): Promise<boolean> {
	try {
		if (!isAgentKey(key)) {
			return false;
		}
		const { algorithm } = await importVerifyKey(
			key,
			key.kty === "EC" ? "ES256" : "PS384",
		);
		// PS384 requires at least 2048 bits (RFC 7518, section 3.5).
		return (
			key.kty !== "RSA" || (algorithm as RsaKeyAlgorithm).modulusLength >= 2048
		);
	} catch {
		return false;
	}
}

/** The entry of the agent list for one agent, or `undefined` if it fails a rule. */
async function readListedAgent(
	value: unknown,
): Promise<[string, ListedAgent] | undefined> {
	const { source, issuer, userAgentTokens, keys } = (value ?? {}) as Record<
		string,
		unknown
	>;
	if (
		typeof source !== "string" ||
		!SOURCE_NAME.test(source) ||
		typeof issuer !== "string" ||
		!isHttpsUrl(issuer) ||
		!Array.isArray(userAgentTokens) ||
		!userAgentTokens.every(isUserAgentToken) ||
		!Array.isArray(keys)
	) {
		return undefined;
	}
	// A key that this SDK cannot use is left out alone, so that a list from a
	// later app version with a new key type still works (contract 4.4).
	const usable = await Promise.all(keys.map(isUsableListKey));
	return [
		issuer,
		{
			source,
			userAgentTokens,
			keys: keys.filter((_, index): _ is Jwk => usable[index]),
		},
	];
}

function isUserAgentToken(token: unknown): boolean {
	return (
		typeof token === "string" &&
		token.length >= 6 &&
		token.length <= 64 &&
		token === token.toLowerCase()
	);
}

function isHttpsUrl(value: string): boolean {
	try {
		return new URL(value).protocol === "https:";
	} catch {
		return false;
	}
}

type AgentList = {
	url: string;
	/** The last good copy, by issuer. */
	agents?: Map<string, ListedAgent>;
	/** When the copy is due for a reload. */
	expires: number;
	/** The earliest start of the next load. */
	nextLoad: number;
	loading?: Promise<void>;
};

/** One agent list for each API URL, by the URL of the list. */
const agentLists = new Map<string, AgentList>();

function agentListUrl(apiUrl: string): string {
	return `${apiUrl.replace(/\/+$/, "")}${AGENT_LIST_PATH}`;
}

function agentList(apiUrl: string): AgentList {
	const url = agentListUrl(apiUrl);
	let list = agentLists.get(url);
	if (!list) {
		list = { url, expires: 0, nextLoad: 0 };
		agentLists.set(url, list);
	}
	return list;
}

async function readAgentList(
	url: string,
	signal: AbortSignal,
): Promise<Map<string, ListedAgent>> {
	const response = await fetch(url, {
		redirect: "manual",
		signal,
		headers: { accept: "application/json" },
	});
	if (response.status !== 200) {
		throw new Error(`the agent list answered ${response.status}`);
	}
	const { success, data } = ((await response.json()) ?? {}) as {
		success?: unknown;
		data?: { version?: unknown; agents?: unknown };
	};
	if (success !== true || data?.version !== 1 || !Array.isArray(data.agents)) {
		throw new Error("the answer is not a version 1 agent list");
	}
	const entries = await Promise.all(data.agents.map(readListedAgent));
	return new Map(entries.filter((entry) => entry !== undefined));
}

/**
 * Start a load of the list, unless one runs or the last one started (or
 * failed) less than a minute ago. A failed load keeps the last good copy.
 * Nothing is logged: an app without the endpoint answers 404 on every load.
 */
function loadAgentList(list: AgentList): Promise<void> | undefined {
	if (list.loading || Date.now() < list.nextLoad) {
		return undefined;
	}
	list.nextLoad = Date.now() + RETRY_MS;
	// In an async function, so that a throw of any step is a failed load.
	list.loading = (async () => {
		// The deadline bounds the whole load, also a fetch that ignores the signal.
		const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
		const deadline = new Promise<never>((_, reject) => {
			signal.addEventListener("abort", () => reject(signal.reason), {
				once: true,
			});
		});
		list.agents = await Promise.race([
			readAgentList(list.url, signal),
			deadline,
		]);
		list.expires = Date.now() + CACHE_TTL_MS;
	})()
		.catch(() => {
			list.nextLoad = Date.now() + RETRY_MS;
		})
		.finally(() => {
			list.loading = undefined;
		});
	return list.loading;
}

/**
 * The list entry of `issuer`. The call waits for one load (3 seconds at most)
 * when no copy has loaded yet, or when the issuer, or the `kid` when given,
 * is not in the copy and the last load started more than a minute ago. It
 * reloads a copy older than an hour without waiting.
 */
async function listedAgent(
	apiUrl: string,
	issuer: string,
	kid: string | undefined,
): Promise<ListedAgent | undefined> {
	const list = agentList(apiUrl);
	const agent = list.agents?.get(issuer);
	const known =
		agent !== undefined &&
		(kid === undefined || agent.keys.some((key) => key.kid === kid));
	const started =
		!known || Date.now() >= list.expires ? loadAgentList(list) : undefined;
	const wait = list.agents ? (known ? undefined : started) : list.loading;
	if (!wait) {
		return agent;
	}
	await wait;
	return list.agents?.get(issuer);
}

/**
 * Load the list in the background when no copy has loaded or the copy is
 * older than an hour. Never waits. For a call that skips the check.
 */
export function refreshAgentList(apiUrl: string): void {
	const list = agentList(apiUrl);
	if (Date.now() >= list.expires) {
		void loadAgentList(list);
	}
}

/**
 * The source of the first list agent with a user agent token that the
 * lowercase `userAgent` contains. It reads the copy in memory only, and
 * never loads the list.
 */
export function sourceFromAgentList(
	apiUrl: string,
	userAgent: string | undefined,
): string | undefined {
	if (!userAgent) {
		return undefined;
	}
	const lower = userAgent.toLowerCase();
	const agents = agentLists.get(agentListUrl(apiUrl))?.agents?.values() ?? [];
	for (const agent of agents) {
		if (agent.userAgentTokens.some((token) => lower.includes(token))) {
			return agent.source;
		}
	}
	return undefined;
}

async function verify(
	token: string,
	apiUrl: string,
): Promise<PoppySession | undefined> {
	const session = decodeJwt(token);
	const issuer = session.payload.iss;
	if (typeof issuer !== "string") {
		return undefined;
	}
	// A built-in agent is known with no list, so its checks come before any
	// load. Another issuer is known only from the list; if not, it is ignored.
	const builtIn = KNOWN_AGENTS.get(issuer);
	let listed: ListedAgent | undefined;
	if (!builtIn) {
		const kid = peekDelegationKid(session.header);
		listed = await listedAgent(apiUrl, issuer, kid);
		if (!listed) {
			return undefined;
		}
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
	if (builtIn) {
		listed = await listedAgent(apiUrl, issuer, kid);
	}
	const source = listed?.source ?? builtIn;
	if (!source) {
		return undefined;
	}
	// The keys of the list, else (none, or no list) the agent's own key set,
	// for a built-in agent only.
	if (!listed?.keys.length && !builtIn) {
		throw new PoppyRefusal("the agent list has no keys for the issuer");
	}
	const keys = listed?.keys.length ? listed.keys : await agentKeys(issuer);
	const agentKey = keys.find((key) => key.kid === kid && isVerifyKey(key, alg));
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
 * agent, or `undefined`. `apiUrl` is the Waniwani API that serves the agent
 * list. Never throws: tracking is best effort, so a token that does not
 * verify leaves the call as it would be without one.
 */
export async function verifyPoppySession(
	token: string,
	apiUrl: string,
): Promise<PoppySession | undefined> {
	try {
		return await verify(token, apiUrl);
	} catch (error) {
		const reason =
			error instanceof PoppyRefusal ? error.message : "verification failed";
		console.warn(`[waniwani] Poppy-Session not verified: ${reason}`);
		return undefined;
	}
}

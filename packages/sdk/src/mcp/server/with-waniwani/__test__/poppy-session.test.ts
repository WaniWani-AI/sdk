import {
	afterEach,
	beforeEach,
	describe,
	expect,
	type Mock,
	spyOn,
	test,
} from "bun:test";
import {
	refreshAgentList,
	resetPoppyCaches,
	sourceFromAgentList,
	verifyPoppySession,
} from "../poppy-session.js";
import {
	AGENT_LIST_URL,
	agentListResponse,
	fetchWithBlockedList,
	MUSE_ISSUER,
	muse,
	museListEntry,
	newEcKey,
	PAP_USER_ID,
	routeFetch,
	TEST_API_URL,
} from "./test-helpers.js";

let clockMs = Date.now();
let nowSpy: ReturnType<typeof spyOn>;
let fetchSpy: Mock<typeof fetch>;
let warn: ReturnType<typeof spyOn>;

beforeEach(() => {
	resetPoppyCaches();
	nowSpy = spyOn(Date, "now").mockImplementation(() => clockMs);
	fetchSpy = spyOn(globalThis, "fetch").mockImplementation(muse.fetch);
	warn = spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
	nowSpy.mockRestore();
	fetchSpy.mockRestore();
	warn.mockRestore();
	resetPoppyCaches();
});

const now = () => Math.floor(Date.now() / 1000);
const allFetched = () => fetchSpy.mock.calls.map(([url]) => String(url));
/** The requests to the agent's host; the agent list is left out. */
const fetched = () => allFetched().filter((url) => url !== AGENT_LIST_URL);
const listLoads = () =>
	allFetched().filter((url) => url === AGENT_LIST_URL).length;
const endpoints = [MUSE_ISSUER, muse.jwksUri];
const museSession = { sessionId: "poppy:task-1", source: "muse" };
const verify = (token: string, apiUrl = TEST_API_URL) =>
	verifyPoppySession(token, apiUrl);

function serveKeys(keys: unknown[]) {
	fetchSpy.mockImplementation(
		routeFetch({ [muse.jwksUri]: [() => Response.json({ keys })] }),
	);
}

describe("verifyPoppySession", () => {
	test("a valid Muse token gives its sid and the source muse", async () => {
		expect(await verify(await muse.token())).toEqual({
			sessionId: "poppy:task-1",
			source: "muse",
		});
	});

	test("a delegation signed with PS384 verifies too", async () => {
		const token = await muse.token({
			delegation: { kid: "rsa-1", signer: muse.rsaKey },
		});
		expect(await verify(token)).toEqual({
			sessionId: "poppy:task-1",
			source: "muse",
		});
	});

	test("the agent keys are cached for one hour", async () => {
		expect(await verify(await muse.token())).toBeDefined();
		expect(fetched()).toEqual(endpoints);
		clockMs += 3_599_000;
		expect(await verify(await muse.token())).toBeDefined();
		expect(fetched()).toEqual(endpoints);
		clockMs += 2_000;
		expect(await verify(await muse.token())).toBeDefined();
		expect(fetched()).toEqual([...endpoints, ...endpoints]);
	});

	test("concurrent cold calls share one metadata and key fetch", async () => {
		const token = await muse.token();
		const results = await Promise.all([verify(token), verify(token)]);
		expect(results[0]).toBeDefined();
		expect(results[1]).toBeDefined();
		expect(fetched()).toEqual(endpoints);
	});

	test("a failed fetch is retried after one minute", async () => {
		fetchSpy.mockImplementation(
			routeFetch({
				[MUSE_ISSUER]: [() => new Response(null, { status: 503 })],
			}),
		);
		expect(await verify(await muse.token())).toBeUndefined();
		expect(fetched()).toEqual([MUSE_ISSUER]);
		clockMs += 59_000;
		expect(await verify(await muse.token())).toBeUndefined();
		expect(fetched()).toEqual([MUSE_ISSUER]);
		clockMs += 2_000;
		expect(await verify(await muse.token())).toBeDefined();
		expect(fetched()).toEqual([MUSE_ISSUER, ...endpoints]);
	});

	test("a key set with no usable key is refused and fetched again after one minute", async () => {
		serveKeys([{ kid: "ec-1" }]);
		expect(await verify(await muse.token())).toBeUndefined();
		expect(fetched()).toEqual(endpoints);
		clockMs += 61_000;
		expect(await verify(await muse.token())).toBeDefined();
		expect(fetched()).toEqual([...endpoints, ...endpoints]);
	});

	test("a null entry before the signing key is ignored", async () => {
		serveKeys([null, ...muse.keys]);
		expect(await verify(await muse.token())).toBeDefined();
	});

	test("keys for encryption or another algorithm are refused", async () => {
		serveKeys([
			{ ...muse.keys[0], kid: "other", use: "enc" },
			{ ...muse.keys[0], kid: "other", alg: "PS384" },
			...muse.keys,
		]);
		const token = await muse.token({ delegation: { kid: "other" } });
		expect(await verify(token)).toBeUndefined();
	});

	test("an agent key that may not verify is refused", async () => {
		serveKeys([{ ...muse.keys[0], key_ops: ["deriveKey"] }, muse.keys[1]]);
		expect(await verify(await muse.token())).toBeUndefined();
	});

	test("a private agent key is refused", async () => {
		const { key_ops: _, ...rsaPrivate } = await crypto.subtle.exportKey(
			"jwk",
			muse.rsaKey,
		);
		serveKeys([muse.keys[0], { ...rsaPrivate, kid: "rsa-1" }]);
		const token = await muse.token({
			delegation: { kid: "rsa-1", signer: muse.rsaKey },
		});
		expect(await verify(token)).toBeUndefined();
	});

	test("a key of another type with the same kid does not hide the signing key", async () => {
		const { alg: _, ...rsaWithoutAlg } = muse.keys[1];
		serveKeys([{ ...rsaWithoutAlg, kid: "ec-1" }, ...muse.keys]);
		expect(await verify(await muse.token())).toBeDefined();
	});

	for (const jwks_uri of ["https://notmuse.ai/keys", "http://muse.ai/keys"]) {
		test(`refuses to fetch keys from ${jwks_uri}`, async () => {
			fetchSpy.mockImplementation(
				routeFetch({
					[MUSE_ISSUER]: [
						() => Response.json({ client_id: MUSE_ISSUER, jwks_uri }),
					],
				}),
			);
			expect(await verify(await muse.token())).toBeUndefined();
			expect(fetched()).toEqual([MUSE_ISSUER]);
			clockMs += 61_000;
			expect(await verify(await muse.token())).toBeDefined();
		});
	}

	test("a delegation containing the private key is refused", async () => {
		const { privateKey } = await newEcKey();
		const { key_ops: _, ...jwk } = await crypto.subtle.exportKey(
			"jwk",
			privateKey,
		);
		const token = await muse.token({ signer: privateKey, delegation: { jwk } });
		expect(await verify(token)).toBeUndefined();
	});

	test("an unsupported algorithm is refused before fetching and stays out of warnings", async () => {
		const token = await muse.token({
			delegation: { kid: "ec-1", alg: "ES256\nmarker" },
		});
		expect(await verify(token)).toBeUndefined();
		expect(warn).toHaveBeenCalledTimes(1);
		const message = String(warn.mock.calls[0][0]);
		expect(message).not.toContain("marker");
		expect(message).not.toContain("\n");
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	test("an empty delegation kid is refused before fetching", async () => {
		const token = await muse.token({ delegation: { kid: "" } });
		expect(await verify(token)).toBeUndefined();
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	test("a fetch error stays out of warnings", async () => {
		fetchSpy.mockImplementation(
			routeFetch({
				[MUSE_ISSUER]: [() => Promise.reject(new Error("network marker"))],
			}),
		);
		expect(await verify(await muse.token())).toBeUndefined();
		expect(warn).toHaveBeenCalledTimes(1);
		expect(String(warn.mock.calls[0][0])).not.toContain("network marker");
		clockMs += 61_000;
		expect(await verify(await muse.token())).toBeDefined();
	});

	test("a Session JWT that the delegated key did not sign is refused", async () => {
		const forged = await muse.token({ signer: (await newEcKey()).privateKey });
		expect(await verify(forged)).toBeUndefined();
	});

	test("a delegation that the agent's key did not sign is refused", async () => {
		const forged = await muse.token({
			delegation: { signer: (await newEcKey()).privateKey },
		});
		expect(await verify(forged)).toBeUndefined();
	});

	test("a delegation from another issuer is refused", async () => {
		const token = await muse.token({
			delegation: { iss: "https://other.example/agent.json" },
		});
		expect(await verify(token)).toBeUndefined();
	});

	test("an expired delegation is refused", async () => {
		const token = await muse.token({
			delegation: { iat: now() - 7200, exp: now() - 3600 },
		});
		expect(await verify(token)).toBeUndefined();
	});

	test("a delegation issued seven days ahead is refused", async () => {
		const iat = now() + 7 * 86400;
		const token = await muse.token({ delegation: { iat, exp: iat + 3600 } });
		expect(await verify(token)).toBeUndefined();
	});

	test("a delegation expiring before issuance is refused", async () => {
		const token = await muse.token({
			delegation: { iat: now(), exp: now() - 1 },
		});
		expect(await verify(token)).toBeUndefined();
	});

	test("a delegation with a future nbf is refused", async () => {
		const token = await muse.token({ delegation: { nbf: now() + 60 } });
		expect(await verify(token)).toBeUndefined();
	});

	test("a delegation that lasts more than 24 hours is refused", async () => {
		const token = await muse.token({
			delegation: { iat: now(), exp: now() + 25 * 3600 },
		});
		expect(await verify(token)).toBeUndefined();
	});

	test("a Session JWT outside the iat window is refused", async () => {
		expect(
			await verify(await muse.token({ iat: now() - 600 })),
		).toBeUndefined();
	});

	test("an expired Session JWT inside the iat window is refused", async () => {
		const token = await muse.token({ iat: now() - 75, exp: now() - 60 });
		expect(await verify(token)).toBeUndefined();
	});

	test("a Session JWT with a future nbf is refused", async () => {
		const token = await muse.token({ nbf: now() + 60 });
		expect(await verify(token)).toBeUndefined();
	});

	test("a sid outside the PAP character set is refused", async () => {
		expect(await verify(await muse.token({ sid: "a b" }))).toBeUndefined();
	});

	test("an unknown issuer is ignored, and the server fetches only the agent list", async () => {
		const token = await muse.token({ iss: "https://agent.example/agent.json" });
		expect(await verify(token)).toBeUndefined();
		expect(allFetched()).toEqual([AGENT_LIST_URL]);
		expect(warn).not.toHaveBeenCalled();
	});

	test("an unknown issuer with a null header is ignored silently", async () => {
		const header = Buffer.from("null").toString("base64url");
		const payload = Buffer.from(JSON.stringify({ iss: TEST_ISSUER })).toString(
			"base64url",
		);
		expect(await verify(`${header}.${payload}.AA`)).toBeUndefined();
		expect(warn).not.toHaveBeenCalled();
	});

	test("a value that is not a JWT is refused without a throw", async () => {
		expect(await verify("not-a-jwt")).toBeUndefined();
	});

	test("a refusal warns with the reason, never the token or the PAP User ID", async () => {
		const token = await muse.token({ iat: now() - 600 });
		await verify(token);
		const logged = JSON.stringify(warn.mock.calls);
		expect(logged).toContain("Poppy-Session");
		expect(logged).not.toContain(token.split(".")[1]);
		expect(logged).not.toContain(PAP_USER_ID);
	});
});

const TEST_ISSUER = "https://agent.example/poppy/agent.json";
const testAgent = await newEcKey();
const testKeys = [
	{
		...(await crypto.subtle.exportKey("jwk", testAgent.publicKey)),
		kid: "test-1",
	},
];
const { key_ops: _, ...testPrivateJwk } = await crypto.subtle.exportKey(
	"jwk",
	testAgent.privateKey,
);
const testSession = { sessionId: "poppy:task-1", source: "test-agent" };

/** An agent that only the list knows, with its own test key pair. */
function testEntry(overrides: Record<string, unknown> = {}) {
	return {
		source: "test-agent",
		issuer: TEST_ISSUER,
		userAgentTokens: ["testagent-bot"],
		keys: testKeys,
		...overrides,
	};
}

function testToken(iss = TEST_ISSUER) {
	return muse.token({
		iss,
		delegation: { kid: "test-1", signer: testAgent.privateKey },
	});
}

function serveList(
	...answers: Array<(init?: RequestInit) => Response | Promise<Response>>
) {
	fetchSpy.mockImplementation(routeFetch({ [AGENT_LIST_URL]: answers }));
}

describe("the agent list from the Waniwani API", () => {
	test("a Muse token verifies with the keys of the list, with no request to muse.ai", async () => {
		serveList(() => agentListResponse([museListEntry()]));
		expect(await verify(await muse.token())).toEqual(museSession);
		expect(allFetched()).toEqual([AGENT_LIST_URL]);
	});

	test("the list request is a GET that accepts JSON and sends no API key", async () => {
		serveList(() => agentListResponse([museListEntry()]));
		await verify(await muse.token(), `${TEST_API_URL}/`);
		const [url, init] = fetchSpy.mock.calls[0];
		expect(String(url)).toBe(AGENT_LIST_URL);
		expect(init?.method).toBeUndefined();
		expect(init?.redirect).toBe("manual");
		expect(init?.headers).toEqual({ accept: "application/json" });
	});

	test("an agent that is only in the list verifies with its keys and gets its source", async () => {
		serveList(() => agentListResponse([museListEntry(), testEntry()]));
		expect(await verify(await testToken())).toEqual(testSession);
		expect(allFetched()).toEqual([AGENT_LIST_URL]);
		expect(warn).not.toHaveBeenCalled();
	});

	test("concurrent cold calls all wait for the same list load", async () => {
		const answer = Promise.withResolvers<Response>();
		serveList(() => answer.promise);
		const tokens = await Promise.all([testToken(), testToken(), testToken()]);
		let settled = 0;
		const calls = tokens.map((token) =>
			verify(token).then((session) => {
				settled++;
				return session;
			}),
		);
		await Bun.sleep(0);
		expect(settled).toBe(0);
		expect(listLoads()).toBe(1);

		answer.resolve(agentListResponse([testEntry()]));
		expect(await Promise.all(calls)).toEqual([
			testSession,
			testSession,
			testSession,
		]);
		expect(listLoads()).toBe(1);
	});

	test("the list entry comes before the built-in entry", async () => {
		serveList(() => agentListResponse([museListEntry({ source: "muse-2" })]));
		expect(await verify(await muse.token())).toEqual({
			sessionId: "poppy:task-1",
			source: "muse-2",
		});
	});

	test("an agent that is only in the list and has no keys is not verified, and its issuer is never fetched", async () => {
		serveList(() => agentListResponse([testEntry({ keys: [] })]));
		expect(await verify(await testToken())).toBeUndefined();
		expect(allFetched()).toEqual([AGENT_LIST_URL]);
	});

	test("Muse with no keys in the list gets its keys from muse.ai, as in 1.0.3", async () => {
		serveList(() => agentListResponse([museListEntry({ keys: [] })]));
		expect(await verify(await muse.token())).toEqual(museSession);
		expect(fetched()).toEqual(endpoints);
	});

	test("Muse with an unusable list key gets its keys from muse.ai", async () => {
		const keys = [{ ...muse.keys[0], x: "" }];
		serveList(() => agentListResponse([museListEntry({ keys })]));
		expect(await verify(await muse.token())).toEqual(museSession);
		expect(fetched()).toEqual(endpoints);
	});

	const shortModulus = Buffer.from(muse.keys[1].n as string, "base64url")
		.subarray(0, 64)
		.toString("base64url");

	test("Muse with a short RSA modulus in the list gets its keys from muse.ai", async () => {
		const keys = [{ ...muse.keys[1], n: shortModulus }];
		serveList(() => agentListResponse([museListEntry({ keys })]));
		const token = await muse.token({
			delegation: { kid: "rsa-1", signer: muse.rsaKey },
		});
		expect(await verify(token)).toEqual(museSession);
		expect(fetched()).toEqual(endpoints);
	});

	test("a valid key next to a 1024-bit RSA key keeps the entry, and the valid key verifies", async () => {
		const n = Buffer.from(muse.keys[1].n as string, "base64url")
			.subarray(0, 128)
			.toString("base64url");
		const keys = [muse.keys[0], { ...muse.keys[1], n }];
		serveList(() => agentListResponse([museListEntry({ keys }), testEntry()]));
		expect(await verify(await muse.token())).toEqual(museSession);
		expect(fetched()).toEqual([]);
		expect(sourceFromAgentList(TEST_API_URL, "muse-personalagent")).toBe(
			"muse",
		);
		expect(await verify(await testToken())).toEqual(testSession);
		// The kid lookup reads the usable keys only, so the left-out kid loads the list again.
		clockMs += 61_000;
		const rsaToken = await muse.token({
			delegation: { kid: "rsa-1", signer: muse.rsaKey },
		});
		expect(await verify(rsaToken)).toBeUndefined();
		expect(listLoads()).toBe(2);
		expect(fetched()).toEqual([]);
	});

	test("a Muse token verifies without a warning when the timeout setup throws", async () => {
		const timeoutSpy = spyOn(AbortSignal, "timeout").mockImplementationOnce(
			() => {
				throw new TypeError("AbortSignal.timeout is not a function");
			},
		);
		try {
			expect(await verify(await muse.token())).toEqual(museSession);
		} finally {
			timeoutSpy.mockRestore();
		}
		expect(fetched()).toEqual(endpoints);
		expect(warn).not.toHaveBeenCalled();
	});

	test("a Muse token verifies without a warning when the list fetch throws synchronously", async () => {
		fetchSpy.mockImplementation(fetchWithBlockedList);
		expect(await verify(await muse.token())).toEqual(museSession);
		expect(listLoads()).toBe(1);
		expect(fetched()).toEqual(endpoints);
		expect(warn).not.toHaveBeenCalled();
	});

	const failures: Array<[string, () => Response | Promise<Response>]> = [
		["an error", () => Promise.reject(new TypeError("fetch failed"))],
		[
			"a 404, from an app without the endpoint",
			() => new Response("", { status: 404 }),
		],
		["a 500", () => new Response(null, { status: 500 })],
		[
			"a redirect",
			() =>
				new Response(null, {
					status: 302,
					headers: { location: "https://elsewhere.example/agents" },
				}),
		],
		[
			"bad JSON",
			() =>
				new Response("{", { headers: { "content-type": "application/json" } }),
		],
		["no envelope", () => Response.json([museListEntry()])],
		[
			"agents that are not an array",
			() => agentListResponse(museListEntry() as never),
		],
		["version 2", () => agentListResponse([museListEntry()], 2)],
	];
	for (const [name, answer] of failures) {
		test(`with ${name} from the API, a Muse token verifies as in 1.0.3, with no log, and the list loads again after a minute`, async () => {
			const error = spyOn(console, "error").mockImplementation(() => {});
			serveList(answer, answer);
			try {
				expect(await verify(await muse.token())).toEqual(museSession);
				expect(await verify(await muse.token())).toEqual(museSession);
				expect(listLoads()).toBe(1);
				expect(fetched()).toEqual(endpoints);
				clockMs += 61_000;
				expect(await verify(await muse.token())).toEqual(museSession);
				expect(listLoads()).toBe(2);
				expect(warn).not.toHaveBeenCalled();
				expect(error).not.toHaveBeenCalled();
			} finally {
				error.mockRestore();
			}
		});
	}

	test("the retry wait starts when the list load fails", async () => {
		serveList(
			() => {
				clockMs += 30_000;
				return new Response(null, { status: 503 });
			},
			() => agentListResponse([museListEntry()]),
		);
		const start = clockMs;
		expect(await verify(await muse.token())).toEqual(museSession);
		expect(fetched()).toEqual(endpoints);
		const failure = clockMs;
		clockMs = start + 61_000;
		expect(await verify(await muse.token())).toEqual(museSession);
		expect(listLoads()).toBe(1);
		clockMs = failure + 61_000;
		expect(await verify(await muse.token())).toEqual(museSession);
		expect(listLoads()).toBe(2);
	});

	async function verifyWithShortTimeout(token: string) {
		const timeouts: number[] = [];
		const timeout = AbortSignal.timeout.bind(AbortSignal);
		const timeoutSpy = spyOn(AbortSignal, "timeout").mockImplementation(
			(ms: number) => {
				timeouts.push(ms);
				return timeout(1);
			},
		);
		try {
			const session = await verify(token);
			expect(timeouts[0]).toBe(3_000);
			return session;
		} finally {
			timeoutSpy.mockRestore();
		}
	}

	test("a list load that hangs ends after 3 seconds, and a Muse token verifies as in 1.0.3", async () => {
		serveList(
			(init) =>
				new Promise<Response>((_, reject) =>
					init?.signal?.addEventListener("abort", () =>
						reject(init.signal?.reason),
					),
				),
		);
		expect(await verifyWithShortTimeout(await muse.token())).toEqual(
			museSession,
		);
		expect(fetched()).toEqual(endpoints);
		expect(warn).not.toHaveBeenCalled();
	});

	test("a list fetch that ignores abort times out and retries after a minute", async () => {
		serveList(
			() => new Promise<Response>(() => {}),
			() => agentListResponse([museListEntry()]),
		);
		expect(await verifyWithShortTimeout(await muse.token())).toEqual(
			museSession,
		);
		expect(fetched()).toEqual(endpoints);
		expect(listLoads()).toBe(1);
		clockMs += 61_000;
		expect(await verify(await muse.token())).toEqual(museSession);
		expect(listLoads()).toBe(2);
		expect(warn).not.toHaveBeenCalled();
	});

	test("a list answer after the deadline keeps the last good copy", async () => {
		const answer = Promise.withResolvers<Response>();
		serveList(
			() => agentListResponse([museListEntry()]),
			() => answer.promise,
		);
		expect(await verify(await muse.token())).toEqual(museSession);
		clockMs += 61_000;
		const token = await testToken();
		expect(await verifyWithShortTimeout(token)).toBeUndefined();
		answer.resolve(agentListResponse([testEntry()]));
		await Bun.sleep(0);
		expect(await verify(token)).toBeUndefined();
		expect(await verify(await muse.token())).toEqual(museSession);
		expect(fetched()).toEqual([]);
		expect(listLoads()).toBe(2);
	});

	test("tokens from unknown issuers load the list at most once a minute", async () => {
		fetchSpy.mockImplementation(
			routeFetch({
				[AGENT_LIST_URL]: () => agentListResponse([museListEntry()]),
			}),
		);
		const unknown = (name: string) =>
			muse.token({ iss: `https://${name}.example/agent.json` });
		const tokens = await Promise.all(["a", "b", "c", "d"].map(unknown));
		expect(await Promise.all(tokens.map((token) => verify(token)))).toEqual([
			undefined,
			undefined,
			undefined,
			undefined,
		]);
		expect(await verify(await unknown("e"))).toBeUndefined();
		expect(listLoads()).toBe(1);
		clockMs += 59_000;
		expect(await verify(await unknown("f"))).toBeUndefined();
		expect(listLoads()).toBe(1);
		clockMs += 2_000;
		expect(await verify(await unknown("g"))).toBeUndefined();
		expect(listLoads()).toBe(2);
		expect(fetched()).toEqual([]);
		expect(warn).not.toHaveBeenCalled();
	});

	test("a kid that is not in the copy loads the list again, at most once a minute", async () => {
		const rotated = await newEcKey();
		const rotatedKey = {
			...(await crypto.subtle.exportKey("jwk", rotated.publicKey)),
			kid: "ec-2",
		};
		serveList(
			() => agentListResponse([museListEntry()]),
			() =>
				agentListResponse([
					museListEntry({ keys: [...muse.keys, rotatedKey] }),
				]),
		);
		const rotatedToken = () =>
			muse.token({ delegation: { kid: "ec-2", signer: rotated.privateKey } });
		expect(await verify(await muse.token())).toEqual(museSession);
		expect(await verify(await rotatedToken())).toBeUndefined();
		expect(listLoads()).toBe(1);
		clockMs += 61_000;
		expect(await verify(await rotatedToken())).toEqual(museSession);
		expect(listLoads()).toBe(2);
		expect(fetched()).toEqual([]);
	});

	test("a list-only agent with a new kid waits for the reload of an old copy", async () => {
		const rotated = await newEcKey();
		const rotatedKey = {
			...(await crypto.subtle.exportKey("jwk", rotated.publicKey)),
			kid: "test-2",
		};
		const answer = Promise.withResolvers<Response>();
		serveList(
			() => agentListResponse([testEntry()]),
			() => answer.promise,
		);
		expect(await verify(await testToken())).toEqual(testSession);
		clockMs += 61 * 60_000;
		const token = await muse.token({
			iss: TEST_ISSUER,
			delegation: { kid: rotatedKey.kid, signer: rotated.privateKey },
		});
		let settled = false;
		const call = verify(token).then((session) => {
			settled = true;
			return session;
		});
		await Bun.sleep(0);
		expect(settled).toBe(false);
		expect(listLoads()).toBe(2);

		answer.resolve(
			agentListResponse([testEntry({ keys: [...testKeys, rotatedKey] })]),
		);
		expect(await call).toEqual(testSession);
		expect(listLoads()).toBe(2);
	});

	/** The result, or "waited" if the call is still open after 1 s (the list deadline is 3 s). */
	function withoutWait<T>(call: Promise<T>) {
		return Promise.race([call, Bun.sleep(1_000).then(() => "waited" as const)]);
	}

	test("the copy is good for one hour, and an old copy reloads without making the call wait", async () => {
		serveList(
			() => agentListResponse([testEntry()]),
			() => new Promise<Response>(() => {}),
		);
		expect(await verify(await testToken())).toEqual(testSession);
		clockMs += 59 * 60_000;
		expect(await verify(await testToken())).toEqual(testSession);
		expect(listLoads()).toBe(1);
		clockMs += 2 * 60_000;
		expect(await withoutWait(verify(await testToken()))).toEqual(testSession);
		expect(listLoads()).toBe(2);
	});

	test("an unknown issuer does not wait for a reload that another call started", async () => {
		serveList(
			() => agentListResponse([testEntry()]),
			() => new Promise<Response>(() => {}),
		);
		expect(await verify(await testToken())).toEqual(testSession);
		clockMs += 61 * 60_000;
		expect(await withoutWait(verify(await testToken()))).toEqual(testSession);
		expect(listLoads()).toBe(2);
		const unknown = await testToken("https://unknown.example/agent.json");
		expect(await withoutWait(verify(unknown))).toBeUndefined();
		expect(listLoads()).toBe(2);
	});

	for (const [status, success, expected] of [
		[200, false, testSession],
		[202, true, testSession],
		[200, true, undefined],
	] as const) {
		const effect = expected ? "keeps" : "replaces";
		test(`an empty list with status ${status} and success ${success} ${effect} the last good copy`, async () => {
			serveList(
				() => agentListResponse([testEntry()]),
				() =>
					Response.json(
						{ success, data: { version: 1, agents: [] } },
						{ status },
					),
			);
			expect(await verify(await testToken())).toEqual(testSession);
			clockMs += 61 * 60_000;
			// The old copy answers, and the reload runs in the background.
			expect(await verify(await testToken())).toEqual(testSession);
			await Bun.sleep(0);
			expect(await verify(await testToken())).toEqual(expected);
			expect(listLoads()).toBe(2);
			expect(warn).not.toHaveBeenCalled();
		});
	}

	test("a failed reload keeps the last good copy, and the next try comes after a minute", async () => {
		serveList(
			() => agentListResponse([testEntry()]),
			() => new Response(null, { status: 503 }),
		);
		expect(await verify(await testToken())).toEqual(testSession);
		clockMs += 61 * 60_000;
		expect(await verify(await testToken())).toEqual(testSession);
		await Bun.sleep(0);
		clockMs += 59_000;
		expect(await verify(await testToken())).toEqual(testSession);
		expect(listLoads()).toBe(2);
		clockMs += 2_000;
		expect(await verify(await testToken())).toEqual(testSession);
		expect(listLoads()).toBe(3);
		expect(warn).not.toHaveBeenCalled();
	});

	test("each API URL has its own copy", async () => {
		const euList =
			"https://eu.test.waniwani.ai/api/v2/agent-traffic/personal-agents";
		fetchSpy.mockImplementation(
			routeFetch({ [euList]: () => agentListResponse([testEntry()]) }),
		);
		expect(
			await verify(await testToken(), "https://eu.test.waniwani.ai"),
		).toEqual(testSession);
		expect(await verify(await testToken())).toBeUndefined();
		expect(allFetched()).toEqual([euList, AGENT_LIST_URL]);
	});

	test("the list reader ignores fields that it does not know", async () => {
		serveList(() =>
			Response.json({
				success: true,
				message: "success",
				requestId: "r-1",
				data: {
					version: 1,
					generatedAt: "2026-12-14T00:00:00Z",
					agents: [
						{
							...testEntry({ keys: [{ ...testKeys[0], x5t: "thumbprint" }] }),
							displayName: "Test agent",
						},
					],
				},
			}),
		);
		expect(await verify(await testToken())).toEqual(testSession);
	});

	const testRsaKey = { ...muse.keys[1], kid: "test-1" };
	const badEntries: Array<[string, Record<string, unknown>]> = [
		["no source", { source: undefined }],
		["a source in capitals", { source: "Test-Agent" }],
		["a source that starts with a dash", { source: "-agent" }],
		["a source of 33 characters", { source: "a".repeat(33) }],
		["an http issuer", { issuer: "http://agent.example/poppy/agent.json" }],
		["an issuer that is not a URL", { issuer: "agent.example" }],
		[
			"user agent tokens that are not an array",
			{ userAgentTokens: "testagent-bot" },
		],
		["a user agent token in capitals", { userAgentTokens: ["TestAgent-Bot"] }],
		["a user agent token of 5 characters", { userAgentTokens: ["agent"] }],
		[
			"a user agent token of 65 characters",
			{ userAgentTokens: ["a".repeat(65)] },
		],
		["keys that are not an array", { keys: testKeys[0] }],
	];
	for (const [name, overrides] of badEntries) {
		test(`an entry with ${name} is dropped alone`, async () => {
			const entry = testEntry(overrides);
			serveList(() => agentListResponse([entry, museListEntry()]));
			const iss = typeof entry.issuer === "string" ? entry.issuer : TEST_ISSUER;
			expect(await verify(await testToken(iss))).toBeUndefined();
			// A dropped entry leaves an unknown issuer, which is ignored with no log.
			expect(warn).not.toHaveBeenCalled();
			expect(
				sourceFromAgentList(TEST_API_URL, "testagent-bot"),
			).toBeUndefined();
			expect(await verify(await muse.token())).toEqual(museSession);
			expect(fetched()).toEqual([]);
		});
	}

	const badKeys: Array<[string, Record<string, unknown>]> = [
		["a key with no kid", { ...testKeys[0], kid: undefined }],
		["a key with an empty kid", { ...testKeys[0], kid: "" }],
		["a private key", { ...testPrivateJwk, kid: "bad-1" }],
		["an EC key with an empty x", { ...testKeys[0], kid: "bad-1", x: "" }],
		[
			"an EC key with a 16-byte x",
			{
				...testKeys[0],
				kid: "bad-1",
				x: Buffer.alloc(16).toString("base64url"),
			},
		],
		["an RSA key with an empty n", { ...testRsaKey, kid: "bad-1", n: "" }],
		[
			"an RSA key with a 64-byte modulus",
			{ ...testRsaKey, kid: "bad-1", n: shortModulus },
		],
		["an RSA key with a private p", { ...testRsaKey, kid: "bad-1", p: "AQ" }],
		["a symmetric key", { kty: "oct", k: "c2VjcmV0", kid: "bad-1" }],
		["a key on another curve", { ...testKeys[0], kid: "bad-1", crv: "P-384" }],
		["a key for encryption", { ...testKeys[0], kid: "bad-1", use: "enc" }],
	];
	for (const [name, key] of badKeys) {
		test(`${name} is left out, and its entry keeps the other keys`, async () => {
			serveList(() =>
				agentListResponse([
					testEntry({ keys: [key, ...testKeys] }),
					museListEntry(),
				]),
			);
			expect(await verify(await testToken())).toEqual(testSession);
			expect(warn).not.toHaveBeenCalled();
			expect(sourceFromAgentList(TEST_API_URL, "testagent-bot")).toBe(
				"test-agent",
			);
			expect(await verify(await muse.token())).toEqual(museSession);
			expect(fetched()).toEqual([]);
			if (key.kid === "bad-1") {
				// The kid lookup reads the usable keys only, so the left-out kid loads the list again.
				clockMs += 61_000;
				const token = await muse.token({
					iss: TEST_ISSUER,
					delegation: { kid: "bad-1", signer: testAgent.privateKey },
				});
				expect(await verify(token)).toBeUndefined();
				expect(listLoads()).toBe(2);
			}
		});
	}

	test("an entry with no usable key stays with no keys, and a list-only agent is not verified", async () => {
		serveList(() =>
			agentListResponse([testEntry({ keys: [{ ...testKeys[0], x: "" }] })]),
		);
		expect(await verify(await testToken())).toBeUndefined();
		expect(allFetched()).toEqual([AGENT_LIST_URL]);
		// The entry stays: the agent is known, and it has no keys (contract 4.3).
		expect(warn).toHaveBeenCalledWith(
			"[waniwani] Poppy-Session not verified: the agent list has no keys for the issuer",
		);
		expect(sourceFromAgentList(TEST_API_URL, "testagent-bot")).toBe(
			"test-agent",
		);
	});
});

describe("sourceFromAgentList", () => {
	test("reads only the copy in memory, and never loads the list", () => {
		expect(
			sourceFromAgentList(TEST_API_URL, "TestAgent-Bot/1.0"),
		).toBeUndefined();
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	test("a user agent that contains a token of a list agent gives its source, in any case", async () => {
		serveList(() => agentListResponse([museListEntry(), testEntry()]));
		await verify(await testToken());
		for (const userAgent of [
			"TestAgent-Bot/1.0",
			"Mozilla/5.0 (compatible; testagent-bot)",
		]) {
			expect(sourceFromAgentList(TEST_API_URL, userAgent)).toBe("test-agent");
		}
		expect(sourceFromAgentList(TEST_API_URL, "TestAgent/1.0")).toBeUndefined();
		expect(sourceFromAgentList(TEST_API_URL, undefined)).toBeUndefined();
		expect(sourceFromAgentList(TEST_API_URL, "")).toBeUndefined();
		expect(
			sourceFromAgentList("https://eu.test.waniwani.ai", "TestAgent-Bot/1.0"),
		).toBeUndefined();
	});
});

describe("refreshAgentList", () => {
	test("loads in the background only when no copy has loaded or the copy is older than an hour", async () => {
		fetchSpy.mockImplementation(
			routeFetch({ [AGENT_LIST_URL]: () => agentListResponse([testEntry()]) }),
		);
		refreshAgentList(TEST_API_URL);
		refreshAgentList(TEST_API_URL);
		await Bun.sleep(0);
		expect(listLoads()).toBe(1);
		expect(sourceFromAgentList(TEST_API_URL, "testagent-bot")).toBe(
			"test-agent",
		);
		clockMs += 59 * 60_000;
		refreshAgentList(TEST_API_URL);
		expect(listLoads()).toBe(1);
		clockMs += 2 * 60_000;
		refreshAgentList(TEST_API_URL);
		expect(listLoads()).toBe(2);
	});
});

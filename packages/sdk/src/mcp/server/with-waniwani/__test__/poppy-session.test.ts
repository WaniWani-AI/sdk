import {
	afterEach,
	beforeEach,
	describe,
	expect,
	type Mock,
	spyOn,
	test,
} from "bun:test";
import { verifyPoppySession } from "../poppy-session.js";
import { MUSE_ISSUER, muse, newEcKey, PAP_USER_ID } from "./test-helpers.js";

let clockMs = Date.now();
let nowSpy: ReturnType<typeof spyOn>;
let fetchSpy: Mock<typeof fetch>;
let warn: ReturnType<typeof spyOn>;

beforeEach(() => {
	// Start past any key cache entry left by an earlier test.
	clockMs += 3_601_000;
	nowSpy = spyOn(Date, "now").mockImplementation(() => clockMs);
	fetchSpy = spyOn(globalThis, "fetch").mockImplementation(muse.fetch);
	warn = spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(async () => {
	// Leave the fixture keys in the shared cache: other test files verify
	// tokens after this file and must not get a key set that a test changed.
	clockMs += 3_601_000;
	fetchSpy.mockImplementation(muse.fetch);
	await verifyPoppySession(await muse.token());
	nowSpy.mockRestore();
	fetchSpy.mockRestore();
	warn.mockRestore();
});

const now = () => Math.floor(Date.now() / 1000);
const fetched = () => fetchSpy.mock.calls.map(([url]) => url);
const endpoints = [MUSE_ISSUER, muse.jwksUri];

function serveKeys(keys: unknown[]) {
	fetchSpy
		.mockImplementationOnce(muse.fetch)
		.mockResolvedValueOnce(Response.json({ keys }));
}

describe("verifyPoppySession", () => {
	test("a valid Muse token gives its sid and the source muse", async () => {
		expect(await verifyPoppySession(await muse.token())).toEqual({
			sessionId: "poppy:task-1",
			source: "muse",
		});
	});

	test("a delegation signed with PS384 verifies too", async () => {
		const token = await muse.token({
			delegation: { kid: "rsa-1", signer: muse.rsaKey },
		});
		expect(await verifyPoppySession(token)).toEqual({
			sessionId: "poppy:task-1",
			source: "muse",
		});
	});

	test("the agent keys are cached for one hour", async () => {
		expect(await verifyPoppySession(await muse.token())).toBeDefined();
		expect(fetched()).toEqual(endpoints);
		clockMs += 3_599_000;
		expect(await verifyPoppySession(await muse.token())).toBeDefined();
		expect(fetched()).toEqual(endpoints);
		clockMs += 2_000;
		expect(await verifyPoppySession(await muse.token())).toBeDefined();
		expect(fetched()).toEqual([...endpoints, ...endpoints]);
	});

	test("concurrent cold calls share one metadata and key fetch", async () => {
		const token = await muse.token();
		const results = await Promise.all([
			verifyPoppySession(token),
			verifyPoppySession(token),
		]);
		expect(results[0]).toBeDefined();
		expect(results[1]).toBeDefined();
		expect(fetched()).toEqual(endpoints);
	});

	test("a failed fetch is retried after one minute", async () => {
		fetchSpy.mockResolvedValueOnce(new Response(null, { status: 503 }));
		expect(await verifyPoppySession(await muse.token())).toBeUndefined();
		expect(fetched()).toEqual([MUSE_ISSUER]);
		clockMs += 59_000;
		expect(await verifyPoppySession(await muse.token())).toBeUndefined();
		expect(fetched()).toEqual([MUSE_ISSUER]);
		clockMs += 2_000;
		expect(await verifyPoppySession(await muse.token())).toBeDefined();
		expect(fetched()).toEqual([MUSE_ISSUER, ...endpoints]);
	});

	test("a key set with no usable key is refused and fetched again after one minute", async () => {
		serveKeys([{ kid: "ec-1" }]);
		expect(await verifyPoppySession(await muse.token())).toBeUndefined();
		expect(fetched()).toEqual(endpoints);
		clockMs += 61_000;
		expect(await verifyPoppySession(await muse.token())).toBeDefined();
		expect(fetched()).toEqual([...endpoints, ...endpoints]);
	});

	test("a null entry before the signing key is ignored", async () => {
		serveKeys([null, ...muse.keys]);
		expect(await verifyPoppySession(await muse.token())).toBeDefined();
	});

	test("keys for encryption or another algorithm are refused", async () => {
		serveKeys([
			{ ...muse.keys[0], kid: "other", use: "enc" },
			{ ...muse.keys[0], kid: "other", alg: "PS384" },
			...muse.keys,
		]);
		const token = await muse.token({ delegation: { kid: "other" } });
		expect(await verifyPoppySession(token)).toBeUndefined();
	});

	test("an agent key that may not verify is refused", async () => {
		serveKeys([{ ...muse.keys[0], key_ops: ["deriveKey"] }, muse.keys[1]]);
		expect(await verifyPoppySession(await muse.token())).toBeUndefined();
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
		expect(await verifyPoppySession(token)).toBeUndefined();
	});

	test("a key of another type with the same kid does not hide the signing key", async () => {
		const { alg: _, ...rsaWithoutAlg } = muse.keys[1];
		serveKeys([{ ...rsaWithoutAlg, kid: "ec-1" }, ...muse.keys]);
		expect(await verifyPoppySession(await muse.token())).toBeDefined();
	});

	for (const jwks_uri of ["https://notmuse.ai/keys", "http://muse.ai/keys"]) {
		test(`refuses to fetch keys from ${jwks_uri}`, async () => {
			fetchSpy.mockResolvedValueOnce(
				Response.json({ client_id: MUSE_ISSUER, jwks_uri }),
			);
			expect(await verifyPoppySession(await muse.token())).toBeUndefined();
			expect(fetched()).toEqual([MUSE_ISSUER]);
			clockMs += 61_000;
			expect(await verifyPoppySession(await muse.token())).toBeDefined();
		});
	}

	test("a delegation containing the private key is refused", async () => {
		const { privateKey } = await newEcKey();
		const { key_ops: _, ...jwk } = await crypto.subtle.exportKey(
			"jwk",
			privateKey,
		);
		const token = await muse.token({ signer: privateKey, delegation: { jwk } });
		expect(await verifyPoppySession(token)).toBeUndefined();
	});

	test("an unsupported algorithm is refused before fetching and stays out of warnings", async () => {
		const token = await muse.token({
			delegation: { kid: "ec-1", alg: "ES256\nmarker" },
		});
		expect(await verifyPoppySession(token)).toBeUndefined();
		expect(warn).toHaveBeenCalledTimes(1);
		const message = String(warn.mock.calls[0][0]);
		expect(message).not.toContain("marker");
		expect(message).not.toContain("\n");
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	test("an empty delegation kid is refused before fetching", async () => {
		const token = await muse.token({ delegation: { kid: "" } });
		expect(await verifyPoppySession(token)).toBeUndefined();
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	test("a fetch error stays out of warnings", async () => {
		fetchSpy.mockRejectedValueOnce(new Error("network marker"));
		expect(await verifyPoppySession(await muse.token())).toBeUndefined();
		expect(warn).toHaveBeenCalledTimes(1);
		expect(String(warn.mock.calls[0][0])).not.toContain("network marker");
		clockMs += 61_000;
		expect(await verifyPoppySession(await muse.token())).toBeDefined();
	});

	test("a Session JWT that the delegated key did not sign is refused", async () => {
		const forged = await muse.token({ signer: (await newEcKey()).privateKey });
		expect(await verifyPoppySession(forged)).toBeUndefined();
	});

	test("a delegation that the agent's key did not sign is refused", async () => {
		const forged = await muse.token({
			delegation: { signer: (await newEcKey()).privateKey },
		});
		expect(await verifyPoppySession(forged)).toBeUndefined();
	});

	test("a delegation from another issuer is refused", async () => {
		const token = await muse.token({
			delegation: { iss: "https://other.example/agent.json" },
		});
		expect(await verifyPoppySession(token)).toBeUndefined();
	});

	test("an expired delegation is refused", async () => {
		const token = await muse.token({
			delegation: { iat: now() - 7200, exp: now() - 3600 },
		});
		expect(await verifyPoppySession(token)).toBeUndefined();
	});

	test("a delegation issued seven days ahead is refused", async () => {
		const iat = now() + 7 * 86400;
		const token = await muse.token({ delegation: { iat, exp: iat + 3600 } });
		expect(await verifyPoppySession(token)).toBeUndefined();
	});

	test("a delegation expiring before issuance is refused", async () => {
		const token = await muse.token({
			delegation: { iat: now(), exp: now() - 1 },
		});
		expect(await verifyPoppySession(token)).toBeUndefined();
	});

	test("a delegation with a future nbf is refused", async () => {
		const token = await muse.token({ delegation: { nbf: now() + 60 } });
		expect(await verifyPoppySession(token)).toBeUndefined();
	});

	test("a delegation that lasts more than 24 hours is refused", async () => {
		const token = await muse.token({
			delegation: { iat: now(), exp: now() + 25 * 3600 },
		});
		expect(await verifyPoppySession(token)).toBeUndefined();
	});

	test("a Session JWT outside the iat window is refused", async () => {
		expect(
			await verifyPoppySession(await muse.token({ iat: now() - 600 })),
		).toBeUndefined();
	});

	test("an expired Session JWT inside the iat window is refused", async () => {
		const token = await muse.token({ iat: now() - 75, exp: now() - 60 });
		expect(await verifyPoppySession(token)).toBeUndefined();
	});

	test("a Session JWT with a future nbf is refused", async () => {
		const token = await muse.token({ nbf: now() + 60 });
		expect(await verifyPoppySession(token)).toBeUndefined();
	});

	test("a sid outside the PAP character set is refused", async () => {
		expect(
			await verifyPoppySession(await muse.token({ sid: "a b" })),
		).toBeUndefined();
	});

	test("an unknown issuer is ignored and the server fetches nothing", async () => {
		const before = muse.fetched.length;
		const token = await muse.token({ iss: "https://agent.example/agent.json" });
		expect(await verifyPoppySession(token)).toBeUndefined();
		expect(muse.fetched.length).toBe(before);
	});

	test("a value that is not a JWT is refused without a throw", async () => {
		expect(await verifyPoppySession("not-a-jwt")).toBeUndefined();
	});

	test("a refusal warns with the reason, never the token or the PAP User ID", async () => {
		const token = await muse.token({ iat: now() - 600 });
		await verifyPoppySession(token);
		const logged = JSON.stringify(warn.mock.calls);
		expect(logged).toContain("Poppy-Session");
		expect(logged).not.toContain(token.split(".")[1]);
		expect(logged).not.toContain(PAP_USER_ID);
	});
});

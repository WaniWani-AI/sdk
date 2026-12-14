import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { verifyPoppySession } from "../poppy-session.js";
import { muse, newEcKey, PAP_USER_ID } from "./test-helpers.js";

let fetchSpy: ReturnType<typeof spyOn>;
let warn: ReturnType<typeof spyOn>;

beforeEach(() => {
	fetchSpy = spyOn(globalThis, "fetch").mockImplementation(muse.fetch);
	warn = spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
	fetchSpy.mockRestore();
	warn.mockRestore();
});

const now = () => Math.floor(Date.now() / 1000);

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

	test("the keys are fetched once, then cached", async () => {
		await verifyPoppySession(await muse.token());
		const before = muse.fetched.length;
		expect(await verifyPoppySession(await muse.token())).toBeDefined();
		expect(muse.fetched.length).toBe(before);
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

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	__resetConsent,
	type Consent,
	getConsent,
	onConsentChange,
	parseConsent,
	setConsent,
	setStartingConsent,
	whenGranted,
} from "../consent";

beforeEach(__resetConsent);
afterEach(__resetConsent);

const unknown = (value: unknown) => value as Consent;

describe("the consent state", () => {
	test("is granted when nothing sets it", () => {
		expect(getConsent()).toBe("granted");
	});

	test("setConsent returns the state in force and ignores a value it does not know", () => {
		expect(setConsent("denied")).toBe("denied");
		expect(setConsent(unknown("GRANTED"))).toBe("denied");
		expect(setConsent(unknown(true))).toBe("denied");
		expect(setConsent(unknown(undefined))).toBe("denied");
		expect(getConsent()).toBe("denied");
	});

	test("a starting state nobody knows reads as pending", () => {
		for (const value of ["", "yes", "GRANTED", null, true]) {
			expect(parseConsent(value)).toBe("pending");
		}
		expect(parseConsent("denied")).toBe("denied");
	});

	test("the last starting state applies until the page calls setConsent", () => {
		setStartingConsent("denied");
		setStartingConsent("pending");
		expect(getConsent()).toBe("pending");

		setConsent("denied");
		setStartingConsent("granted");
		expect(getConsent()).toBe("denied");
	});

	test("an ignored value does not count as a call to setConsent", () => {
		setConsent(unknown("nope"));
		setStartingConsent("pending");
		expect(getConsent()).toBe("pending");
	});

	test("a listener that throws does not stop the next one", () => {
		const seen: Consent[] = [];
		const stops = [
			onConsentChange(() => {
				throw new Error("storage blocked");
			}),
			onConsentChange((consent) => seen.push(consent)),
		];
		setConsent("pending");
		for (const stop of stops) {
			stop();
		}
		expect(seen).toEqual(["pending"]);
	});
});

describe("whenGranted", () => {
	test("runs at once when granted", () => {
		let runs = 0;
		whenGranted(() => runs++);
		expect(runs).toBe(1);
	});

	test("held while pending, then runs once", () => {
		let runs = 0;
		setConsent("pending");
		whenGranted(() => runs++);
		expect(runs).toBe(0);
		setConsent("granted");
		setConsent("pending");
		setConsent("granted");
		expect(runs).toBe(1);
	});

	test("denied drops it for good", () => {
		let runs = 0;
		setConsent("pending");
		whenGranted(() => runs++);
		setConsent("denied");
		whenGranted(() => runs++);
		setConsent("granted");
		expect(runs).toBe(0);
	});

	test("a cancelled run never happens", () => {
		let runs = 0;
		setConsent("pending");
		whenGranted(() => runs++)();
		setConsent("granted");
		expect(runs).toBe(0);
	});
});

import { describe, expect, test } from "bun:test";
import { checkFlowFields, isFlowFields } from "../cli/flow-fields.js";

const zip = { path: "zipCode", listed: true };

/** The level reported for `path`, next to a field that is listed properly. */
function levelOf(path: string, listed: boolean): string | undefined {
	return checkFlowFields([zip, { path, listed }])[0]?.level;
}

describe("checkFlowFields", () => {
	test("passes a flow that lists a harmless field and keeps a personal one private", () => {
		expect(checkFlowFields([zip, { path: "email", listed: false }])).toEqual([]);
	});

	test("refuses restricted data, listed or not, in a group or not", () => {
		for (const path of [
			"ssn",
			"SSN",
			"socialSecurityNumber",
			"cardNumber",
			"credit_card_number",
			"cvv",
			"password",
			"driver.ssn",
		]) {
			expect(levelOf(path, false)).toBe("error");
			expect(levelOf(path, true)).toBe("error");
		}
	});

	test("does not take a name that only contains a restricted word", () => {
		for (const path of ["loyaltyCardNumber", "hasPassword", "cardFee", "assn"]) {
			expect(levelOf(path, false)).toBeUndefined();
		}
	});

	test("warns when a listed field looks personal", () => {
		for (const path of ["licensePlate", "ein", "driver.email", "phone_number", "birthDate"]) {
			expect(levelOf(path, true)).toBe("warning");
		}
		for (const path of ["locale", "plan", "vintage", "emailed"]) {
			expect(levelOf(path, true)).toBeUndefined();
		}
	});

	test("warns when a flow lists nothing, and not when it has no state", () => {
		const problems = checkFlowFields([{ path: "zipCode", listed: false }]);
		expect(problems.map((problem) => problem.level)).toEqual(["warning"]);
		expect(problems[0]?.message).toContain("prefillable()");
		expect(checkFlowFields([])).toEqual([]);
	});
});

test("isFlowFields rejects a flow compiled by an SDK that reports no fields", () => {
	expect(isFlowFields(undefined)).toBe(false);
	expect(isFlowFields([zip])).toBe(true);
});

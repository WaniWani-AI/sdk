/**
 * What `waniwani check` says about the state fields of a flow.
 *
 * It reads names only, so it catches the obvious cases and no more: a field
 * called `memo` that holds a card number passes.
 */

/** One entry of a compiled flow's `stateFields`, as the SDK reports it. */
export type FlowField = { path: string; listed: boolean };

export type FlowFieldProblem = {
	level: "error" | "warning";
	message: string;
	hint: string;
};

/**
 * Data OpenAI's plugin guidelines forbid an app to collect at all. Whole names
 * only, so `loyaltyCardNumber` and `hasPassword` pass.
 */
const RESTRICTED =
	/^(ssn|social_security(_number|_no)?|((credit|debit|payment|bank)_)?card_(number|no|num)|(card_)?(cvv|cvc)2?|(card_)?security_code|password|passwd)$/;

/** Words that make a field name look personal to an app directory reviewer. */
const SENSITIVE = new Set([
	"address",
	"birth",
	"birthdate",
	"card",
	"dob",
	"ein",
	"email",
	"iban",
	"income",
	"licence",
	"license",
	"mobile",
	"passport",
	"phone",
	"plate",
	"salary",
	"ssn",
	"vin",
]);

/** `driver.licensePlate` as `license_plate`: the member's own name, in words. */
function wordsOf(path: string): string {
	const name = path.slice(path.lastIndexOf(".") + 1);
	return name
		.replace(/([a-z0-9])([A-Z])/g, "$1_$2")
		.replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
		.replace(/[^a-zA-Z0-9]+/g, "_")
		.toLowerCase();
}

/** Whether `value` is the field list a compiled flow carries. SDK 1.1 and below send none. */
export function isFlowFields(value: unknown): value is FlowField[] {
	return (
		Array.isArray(value) &&
		value.every((field) => typeof field?.path === "string" && typeof field.listed === "boolean")
	);
}

export function checkFlowFields(fields: readonly FlowField[]): FlowFieldProblem[] {
	const problems: FlowFieldProblem[] = [];

	for (const { path, listed } of fields) {
		const words = wordsOf(path);
		if (RESTRICTED.test(words)) {
			problems.push({
				level: "error",
				message: `the state field "${path}" collects data an app may not ask for in chat`,
				hint: "OpenAI's plugin guidelines forbid collecting card numbers, social security numbers and passwords. Send the user to your own site for that step. If the field holds something else, rename it.",
			});
			continue;
		}
		if (listed && words.split("_").some((word) => SENSITIVE.has(word))) {
			problems.push({
				level: "warning",
				message: `the state field "${path}" is marked prefillable() and its name looks personal`,
				hint: "prefillable() names the field in the public tool listing, and an app directory review can reject it. Remove the mark: the flow still asks for the field, and still takes it once the conversation is under way.",
			});
		}
	}

	if (fields.length > 0 && !fields.some((field) => field.listed)) {
		problems.push({
			level: "warning",
			message: "no state field is marked prefillable()",
			hint: "the model does not know the field names on its first call, so an answer in the user's first message can be lost. Mark the 2 to 4 fields a user often states up front (a postcode, a plan, the language), never a personal identifier or a computed value.",
		});
	}
	return problems;
}

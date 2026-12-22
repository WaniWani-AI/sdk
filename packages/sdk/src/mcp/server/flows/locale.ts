import type { z } from "zod";
import { hasFieldMarkWithin } from "./field-marks";
import { introspectField } from "./field-schema";
import { isFilled } from "./nested";

/** ChatGPT sends the user's locale (BCP 47) under this key on every tool call. */
const OPENAI_LOCALE_KEY = "openai/locale";

const LOCALE_FIELD = "locale";

const normalize = (tag: string) => tag.trim().replace(/_/g, "-").toLowerCase();
const languageOf = (tag: string) => normalize(tag).split("-")[0];

/** The enum value for `tag`: the same tag first, then the same language. */
function matchLocale(tag: string, values: string[]): string | undefined {
	return (
		values.find((value) => normalize(value) === normalize(tag)) ??
		values.find((value) => normalize(value) === languageOf(tag)) ??
		values.find((value) => languageOf(value) === languageOf(tag))
	);
}

/**
 * Fill an empty `locale` field from the host's locale. The model's value wins,
 * because it follows the language the user writes in, while the host's follows
 * the language of its interface.
 *
 * It applies to a field named `locale`, marked `prefillable()`, that is a
 * `z.enum`: the enum says which form the flow expects (`fr` or `fr-FR`), and a
 * free string does not. The locale is a hint from the client, so nothing may
 * rely on it for access control.
 */
export function withHostLocale(
	state: Record<string, unknown>,
	stateSchema: Record<string, z.ZodType> | undefined,
	meta: Record<string, unknown> | undefined,
): Record<string, unknown> {
	const schema = stateSchema?.[LOCALE_FIELD];
	const tag = meta?.[OPENAI_LOCALE_KEY];
	if (
		!schema ||
		!hasFieldMarkWithin(schema, "prefillable") ||
		isFilled(state[LOCALE_FIELD]) ||
		typeof tag !== "string"
	) {
		return state;
	}
	const locale = matchLocale(tag, introspectField(schema).values ?? []);
	return locale ? { ...state, [LOCALE_FIELD]: locale } : state;
}

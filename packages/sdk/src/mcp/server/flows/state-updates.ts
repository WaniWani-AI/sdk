/**
 * Which `stateUpdates` values a call may write, the fields a run has asked,
 * and the fields the tool listing names.
 *
 * The session's first question or widget lists the flow's fields in `fields`
 * (see `listStateFields`), and each question names its own field again with a
 * `fieldSchema`. A call may write:
 *
 * - the answer to a field the run has asked, as sent;
 * - any other declared field, or member of a `z.object` group, whose value
 *   fits the field's schema. The flow then skips the question that would ask
 *   it, and a field no question asks (a classification the opener implies, a
 *   locale) can be set at all.
 *
 * `tools/list` is a different audience: app directory reviewers read it, and
 * they reject listings over sensitive field names. It names a field only when
 * the author marks it `prefillable()` (see `stateUpdatesSchema`).
 *
 * A field marked `neverPrefilled()` takes a value only once the run has asked
 * it, and `fields` leaves it out: a consent, an attestation, a widget pick
 * that must happen on screen.
 *
 * Every other state field is in `fields` and writable. A value the conversation
 * must never set (a lookup id, a price the user must not choose) stays out of
 * `state`: the node that needs it computes it, or keeps it in a server-side
 * store keyed by `ctx.sessionId`.
 */

import { z } from "zod";
import type { FieldSchemaInfo, FlowContent } from "./@types";
import { hasFieldMark, hasFieldMarkWithin, markField } from "./field-marks";
import { introspectField, resolveFieldZodType } from "./field-schema";
import { expandDotPaths, getObjectShape, isRecord } from "./nested";

type StateSchema = Record<string, z.ZodType>;

/**
 * Mark a state field the conversation may only fill when the flow asks for
 * it, such as a consent, an attestation, or a widget pick that must happen on
 * screen. A value sent before that question came up is dropped, and the
 * session's `fields` listing leaves the field out.
 *
 * ```ts
 * shareConsent: neverPrefilled(z.boolean().describe("Agrees to share data with partners")),
 * ```
 *
 * Like `redacted()`, apply it at the end of the schema chain. The two combine.
 */
export function neverPrefilled<T extends z.ZodType>(schema: T): T {
	return markField(schema, "neverPrefilled");
}

/**
 * Name a state field in the flow's tool listing (`tools/list`), so the model
 * knows it before its first call and can send what the user's first message
 * already says. Without it the model learns the field names from the flow's
 * first response.
 *
 * ```ts
 * zipCode: prefillable(z.string().describe("US ZIP code of the home")),
 * ```
 *
 * The listing is public: app directory reviewers read it. Mark the few fields a
 * user states up front (a postcode, a plan, a language), and never a personal
 * identifier or a value the flow computes. On a `z.object` group it names every
 * member except those marked `redacted()` or `neverPrefilled()`.
 *
 * `compile()` throws when the same field is also `redacted()` or
 * `neverPrefilled()`.
 */
export function prefillable<T extends z.ZodType>(schema: T): T {
	return markField(schema, "prefillable");
}

function takesPrefill(schema: z.ZodType): boolean {
	return !hasFieldMark(schema, "neverPrefilled");
}

/** The fields one response asks the user, or a widget, to fill. */
export function fieldsAskedBy(content: FlowContent): string[] {
	if (content.status === "interrupt") {
		if (content.questions) {
			return content.questions.map((q) => q.field);
		}
		return content.field ? [content.field] : [];
	}
	if (content.status === "widget" && content.field) {
		return [content.field];
	}
	return [];
}

/** The run's asked fields once `content` has gone out. */
export function addAskedFields(
	asked: readonly string[],
	content: FlowContent,
): string[] {
	return [...new Set([...asked, ...fieldsAskedBy(content)])];
}

/**
 * Every field a call may fill before its question comes up, keyed the way
 * `stateUpdates` takes it: a top-level field by name, a member of a
 * `z.object` group as a dot-path. Returns `undefined` when there is none.
 */
export function listStateFields(
	stateSchema: StateSchema | undefined,
): Record<string, FieldSchemaInfo> | undefined {
	const listed: Record<string, FieldSchemaInfo> = {};
	for (const [key, schema] of Object.entries(stateSchema ?? {})) {
		if (!takesPrefill(schema)) {
			continue;
		}
		const shape = getObjectShape(schema);
		if (!shape) {
			listed[key] = introspectField(schema);
			continue;
		}
		for (const [member, memberSchema] of Object.entries(shape)) {
			if (takesPrefill(memberSchema)) {
				listed[`${key}.${member}`] = introspectField(memberSchema);
			}
		}
	}
	return Object.keys(listed).length > 0 ? listed : undefined;
}

/** One field of a flow, and whether the tool listing names it. */
export type FlowStateField = {
	/** Field name, or a dot-path for a member of a `z.object` group. */
	path: string;
	listed: boolean;
};

const KEPT_PRIVATE = ["redacted", "neverPrefilled"] as const;

/**
 * Every state field, with whether `tools/list` names it. Throws on a field that
 * is marked `prefillable()` and also marked to stay private, whichever of the
 * two sits on its group.
 */
export function collectStateFields(
	flowId: string,
	stateSchema: StateSchema | undefined,
): FlowStateField[] {
	const assertListable = (path: string, schemas: z.ZodType[]) => {
		for (const mark of KEPT_PRIVATE) {
			if (schemas.some((schema) => hasFieldMarkWithin(schema, mark))) {
				throw new Error(
					`[waniwani] createFlow "${flowId}": state field "${path}" is marked both prefillable() and ${mark}(). ` +
						`prefillable() names the field in the public tool listing. Remove one of the two.`,
				);
			}
		}
	};

	const fields: FlowStateField[] = [];
	for (const [key, schema] of Object.entries(stateSchema ?? {})) {
		const marked = hasFieldMarkWithin(schema, "prefillable");
		if (marked) {
			assertListable(key, [schema]);
		}
		const shape = getObjectShape(schema);
		if (!shape) {
			fields.push({ path: key, listed: marked });
			continue;
		}
		for (const [member, memberSchema] of Object.entries(shape)) {
			const path = `${key}.${member}`;
			const memberMarked = hasFieldMarkWithin(memberSchema, "prefillable");
			if (memberMarked) {
				assertListable(path, [schema, memberSchema]);
			}
			const keptPrivate = KEPT_PRIVATE.some((mark) =>
				hasFieldMarkWithin(memberSchema, mark),
			);
			fields.push({ path, listed: memberMarked || (marked && !keptPrivate) });
		}
	}
	return fields;
}

/** One field's JSON Schema in the listing, from its `FieldSchemaInfo`. */
function listedField(info: FieldSchemaInfo): Record<string, unknown> {
	return {
		...(info.type === "enum"
			? { type: "string", enum: info.values }
			: info.type === "unknown"
				? {}
				: { type: info.type }),
		...(info.description ? { description: info.description } : {}),
	};
}

/**
 * A property that lists as `jsonSchema` in `tools/list` and accepts any value
 * when the MCP server parses the call. Zod copies `.meta()` into the JSON
 * Schema it emits, so the model sees each field's type and enum values, while
 * the call never fails on a value that does not fit: `acceptStateUpdates`
 * judges each value on its own and drops the ones that fail.
 */
function listedProperty(jsonSchema: Record<string, unknown>): z.ZodType {
	return z.unknown().optional().meta(jsonSchema);
}

/**
 * The `stateUpdates` parameter of the flow tool. It names the `listed` fields
 * as optional properties with their type, enum values and description, and a
 * member of a `z.object` group sits under its group. Any other key is accepted:
 * the flow's responses name the rest of its fields. A flow that lists no field
 * gets a plain record.
 */
export function stateUpdatesSchema(
	stateSchema: StateSchema | undefined,
	fields: readonly FlowStateField[],
): z.ZodType<Record<string, unknown> | undefined> {
	const properties: Record<string, Record<string, unknown>> = {};
	for (const { path, listed } of fields) {
		const schema = listed ? resolveFieldZodType(stateSchema, path) : undefined;
		if (!schema) {
			continue;
		}
		const jsonSchema = listedField(introspectField(schema));
		const dot = path.indexOf(".");
		if (dot === -1) {
			properties[path] = jsonSchema;
			continue;
		}
		const group = path.slice(0, dot);
		if (!properties[group]) {
			const description = stateSchema?.[group]?.description;
			properties[group] = {
				type: "object",
				...(description ? { description } : {}),
				properties: {},
			};
		}
		const members = properties[group].properties as Record<string, unknown>;
		members[path.slice(dot + 1)] = jsonSchema;
	}

	if (Object.keys(properties).length === 0) {
		return z
			.record(z.string(), z.unknown())
			.optional()
			.describe(
				'Values for the flow\'s fields, keyed by the field names its responses give. For nested fields, use dot-paths like "driver.name".',
			);
	}
	return z
		.object(
			Object.fromEntries(
				Object.entries(properties).map(([key, jsonSchema]) => [
					key,
					listedProperty(jsonSchema),
				]),
			),
		)
		.catchall(z.unknown())
		.optional()
		.describe(
			"Values for the flow's fields that the user has stated. The properties below are known from the start; the flow's responses name its other fields, which go here under those names. For nested fields, use dot-paths like \"driver.name\".",
		);
}

async function prefills(
	schema: z.ZodType | undefined,
	value: unknown,
): Promise<boolean> {
	return (
		schema !== undefined &&
		takesPrefill(schema) &&
		(await schema.safeParseAsync(value)).success
	);
}

/**
 * The part of `updates` a call writes to state. Dot-paths are expanded first,
 * so `{ "driver.name": … }` and `{ driver: { name: … } }` are judged alike. A
 * question on a whole group (`driver`) accepts every key inside it, and a
 * question on one member (`driver.name`) accepts that member as sent.
 *
 * A record written before the engine tracked asked fields has no `asked`, so
 * that one call merges everything rather than drop the answer to a question
 * it has no record of.
 */
export async function acceptStateUpdates({
	updates,
	asked,
	stateSchema,
}: {
	updates: Record<string, unknown> | undefined;
	asked: readonly string[] | undefined;
	stateSchema: StateSchema | undefined;
}): Promise<Record<string, unknown>> {
	const expanded = expandDotPaths(updates ?? {});
	if (!asked) {
		return expanded;
	}
	const askedSet = new Set(asked);
	const declared = (key: string, schema: Record<string, z.ZodType>) =>
		Object.hasOwn(schema, key) ? schema[key] : undefined;

	const accepted: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(expanded)) {
		if (askedSet.has(key)) {
			accepted[key] = value;
			continue;
		}
		const schema = declared(key, stateSchema ?? {});
		const shape = schema ? getObjectShape(schema) : null;
		if (!schema || !shape || !isRecord(value)) {
			if (await prefills(schema, value)) {
				accepted[key] = value;
			}
			continue;
		}
		const members: Record<string, unknown> = {};
		for (const [member, memberValue] of Object.entries(value)) {
			if (
				askedSet.has(`${key}.${member}`) ||
				(takesPrefill(schema) &&
					(await prefills(declared(member, shape), memberValue)))
			) {
				members[member] = memberValue;
			}
		}
		if (Object.keys(members).length > 0) {
			accepted[key] = members;
		}
	}
	return accepted;
}

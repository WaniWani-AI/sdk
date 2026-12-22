import type { ZodRawShapeCompat } from "@modelcontextprotocol/sdk/server/zod-compat.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type {
	CallToolResult,
	ServerNotification,
	ServerRequest,
	ToolAnnotations,
} from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";
import type { ScopedWaniWaniClient } from "../scoped-client";
import type { McpServer } from "../types";
import type { FieldSchemaInfo } from "./field-schema";
import type { FlowStore } from "./flow-store";
import type { FlowOutputSchema } from "./output-schema";
import type { FlowStateField } from "./state-updates";

export type { FieldSchemaInfo };

export type { McpServer };

/**
 * A tool object `showWidget` can render, as opposed to a bare tool name.
 *
 * Structural on purpose: anything carrying these four members satisfies it,
 * so a server that registers its tools by hand keeps working without
 * importing a factory from this package.
 */
export type RegisteredTool = {
	id: string;
	title: string;
	description: string;
	/** Register the tool on the server */
	register: (server: McpServer) => Promise<void>;
};

// ============================================================================
// Sentinel constants
// ============================================================================

export const START = "__start__" as const;
export const END = "__end__" as const;

// ============================================================================
// Signal types — returned by node handlers to control flow behavior
// ============================================================================

const INTERRUPT = Symbol.for("waniwani.flow.interrupt");
const WIDGET = Symbol.for("waniwani.flow.widget");

/** A single question within an interrupt step */
export type InterruptQuestion = {
	/** Question to ask the user */
	question: string;
	/** State key where the answer will be stored */
	field: string;
	/** Optional suggestions to present as options */
	suggestions?: string[];
	/** Hidden context/instructions for this specific question (not shown to user directly) */
	context?: string;
	/** Validation function — runs after the user answers, before advancing to the next node */
	// biome-ignore lint/suspicious/noConfusingVoidType: void is needed so `async () => {}` compiles
	validate?: (value: unknown) => MaybePromise<Record<string, unknown> | void>;
};

/**
 * Interrupt signal — pauses the flow and asks the user one or more questions.
 * Single-question and multi-question interrupts use the same type.
 */
export type InterruptSignal = {
	readonly __type: typeof INTERRUPT;
	/** Questions to ask — ask all in one conversational message */
	questions: InterruptQuestion[];
	/** Overall hidden context/instructions for the assistant (not shown to user directly) */
	context?: string;
};

export type WidgetSignal = {
	readonly __type: typeof WIDGET;
	/** The id of the display tool to delegate rendering to */
	tool: string;
	/** Data to pass to the display tool */
	data?: Record<string, unknown>;
	/**
	 * Whether the user is expected to interact with the widget before the flow continues.
	 * Defaults to true. Set to false for informational widgets that should render and then
	 * immediately advance to the next flow step.
	 */
	interactive?: boolean;
	/**
	 * State key this widget fills — enables auto-skip when the field is already in state.
	 * Pass this so the engine can skip the widget step when the answer is already known.
	 */
	field?: string;
};

/**
 * Create an interrupt signal — pauses the flow and asks the user a question.
 * Used internally by the engine. Flow authors use the typed `interrupt` from the node context.
 *
 * Accepts an object where each key is a field name and the value describes the question.
 * The only reserved key is `context` (string) for overall hidden AI instructions.
 */
export function interrupt(
	fields: Record<string, unknown>,
	config?: { context?: string },
): InterruptSignal {
	const context = config?.context;
	const questions: InterruptQuestion[] = [];

	for (const [key, value] of Object.entries(fields)) {
		if (typeof value === "object" && value !== null && "question" in value) {
			const q = value as {
				question: string;
				suggestions?: string[];
				context?: string;
				validate?: (
					value: unknown,
					// biome-ignore lint/suspicious/noConfusingVoidType: void is needed so `async () => {}` compiles
				) => MaybePromise<Record<string, unknown> | void>;
			};
			questions.push({
				question: q.question,
				field: key,
				suggestions: q.suggestions,
				context: q.context,
				validate: q.validate,
			});
		}
	}

	return {
		__type: INTERRUPT,
		questions,
		context,
	};
}

type ShowWidgetConfig = {
	data?: Record<string, unknown>;
	/**
	 * @deprecated REMOVED. The engine now emits a standardized instruction telling
	 * the AI to call the widget tool. Return any per-widget description from the
	 * widget tool's own response instead. Typed as `never` so passing it is a
	 * compile-time error; the runtime check below catches JS callers as a safety net.
	 */
	description?: never;
	interactive?: boolean;
	field?: string;
};

/**
 * Create a widget signal — pauses the flow and delegates rendering to a display tool.
 * Used internally by the engine. Flow authors use the typed `showWidget` from the node context.
 */
export function showWidget(
	config: ShowWidgetConfig & { tool: RegisteredTool | string },
): WidgetSignal;
/**
 * @deprecated Use the object form: `showWidget({ tool, data, field, interactive })`.
 * The positional form will be removed in v0.13.0
 */
export function showWidget(
	tool: RegisteredTool | string,
	config: ShowWidgetConfig,
): WidgetSignal;
export function showWidget(
	toolOrConfig:
		| RegisteredTool
		| string
		| (ShowWidgetConfig & { tool: RegisteredTool | string }),
	maybeConfig?: ShowWidgetConfig,
): WidgetSignal {
	const isObjectForm =
		typeof toolOrConfig === "object" &&
		toolOrConfig !== null &&
		"tool" in toolOrConfig;
	const tool = isObjectForm ? toolOrConfig.tool : toolOrConfig;
	const config: ShowWidgetConfig = isObjectForm
		? toolOrConfig
		: (maybeConfig ?? {});
	if ((config as { description?: unknown }).description !== undefined) {
		const toolId = typeof tool === "string" ? tool : tool.id;
		throw new Error(
			`showWidget("${toolId}", { description }) is no longer supported. ` +
				`The engine now emits a standardized instruction telling the AI to call ` +
				`the widget tool. Return any per-widget description from the "${toolId}" ` +
				`tool's own response instead.`,
		);
	}
	const { data, interactive, field } = config;
	return {
		__type: WIDGET,
		tool: typeof tool === "string" ? tool : tool.id,
		...(data !== undefined ? { data } : {}),
		...(interactive !== undefined ? { interactive } : {}),
		...(field !== undefined ? { field } : {}),
	};
}

export function isInterrupt(value: unknown): value is InterruptSignal {
	return (
		typeof value === "object" &&
		value !== null &&
		"__type" in value &&
		(value as InterruptSignal).__type === INTERRUPT
	);
}

export function isWidget(value: unknown): value is WidgetSignal {
	return (
		typeof value === "object" &&
		value !== null &&
		"__type" in value &&
		(value as WidgetSignal).__type === WIDGET
	);
}

// ============================================================================
// Node context & handler
// ============================================================================

export type MaybePromise<T> = T | Promise<T>;

// ============================================================================
// Nested state utility types
// ============================================================================

/** Deep partial — allows partial updates at any nesting level (for z.object state fields). */
export type DeepPartial<T> = {
	[K in keyof T]?: T[K] extends Record<string, unknown>
		? DeepPartial<T[K]>
		: T[K];
};

/**
 * Extract known (non-index-signature) string keys from a type.
 * Zod v4's z.object() adds `[key: string]: unknown` to inferred types,
 * so we filter those out to get only the declared field names.
 */
type KnownStringKeys<T> = Extract<
	keyof {
		[K in keyof T as string extends K
			? never
			: number extends K
				? never
				: K]: T[K];
	},
	string
>;

/**
 * Union of all valid field paths for a state type.
 * - Flat fields produce their key: `"email"`
 * - `z.object()` fields produce dot-paths to sub-fields: `"driver.name"`, `"driver.license"`
 * - Arrays and general records (`z.record()`) are treated as flat fields.
 * - Only 1 level of nesting is supported.
 */
export type FieldPaths<TState> = {
	[K in Extract<keyof TState, string>]: NonNullable<TState[K]> extends unknown[]
		? K
		: NonNullable<TState[K]> extends Record<string, unknown>
			? KnownStringKeys<NonNullable<TState[K]>> extends never
				? K
				: K | `${K}.${KnownStringKeys<NonNullable<TState[K]>>}`
			: K;
}[Extract<keyof TState, string>];

/** Resolve a dot-path to the value type at that path in TState. */
export type ResolveFieldType<
	TState,
	P extends string,
> = P extends `${infer Parent}.${infer Child}`
	? Parent extends keyof TState
		? Child extends keyof NonNullable<TState[Parent]>
			? NonNullable<TState[Parent]>[Child]
			: never
		: never
	: P extends keyof TState
		? TState[P]
		: never;

// ============================================================================
// Typed interrupt & showWidget
// ============================================================================

/**
 * Typed interrupt function — available on the node context.
 *
 * First argument: an object where each key is a field path and each value
 * describes the question for that field. Use dot-paths for nested state fields.
 * `validate` receives the field's value typed from the Zod schema.
 *
 * Second argument (optional): config with overall hidden AI instructions.
 *
 * @example
 * ```ts
 * // Flat field
 * interrupt({ breed: { question: "What breed is your pet?" } })
 *
 * // Nested field (z.object in state)
 * interrupt({ "driver.name": { question: "Driver's name?" } })
 *
 * // Multiple questions with context
 * interrupt(
 *   {
 *     "driver.name": { question: "Name?" },
 *     "driver.license": { question: "License?" },
 *   },
 *   { context: "Ask both questions naturally." },
 * )
 * ```
 */
export type TypedInterrupt<TState> = (
	fields: {
		[P in FieldPaths<TState>]?: {
			question: string;
			validate?: (
				value: ResolveFieldType<TState, P>,
				// biome-ignore lint/suspicious/noConfusingVoidType: void is needed so `async () => {}` compiles
			) => MaybePromise<DeepPartial<TState> | void>;
			suggestions?: string[];
			context?: string;
		};
	},
	config?: {
		/** Overall hidden context/instructions for the assistant (not shown to user directly) */
		context?: string;
	},
) => InterruptSignal;

/**
 * Typed showWidget function — available on the node context.
 * The `field` parameter accepts field paths (flat or dot-path for nested state).
 *
 * Prefer the object form: `showWidget({ tool, data, field, interactive })`.
 * The positional form `showWidget(tool, config)` is deprecated.
 */
export type TypedShowWidgetConfig<TState> = {
	data?: Record<string, unknown>;
	/**
	 * @deprecated REMOVED. The engine now emits a standardized instruction telling
	 * the AI to call the widget tool. Return any per-widget description from the
	 * widget tool's own response instead. Typed as `never` so passing it is a
	 * compile-time error pointing authors at the new channel.
	 */
	description?: never;
	interactive?: boolean;
	field?: FieldPaths<TState>;
};

export type TypedShowWidget<TState> = {
	(
		config: TypedShowWidgetConfig<TState> & { tool: RegisteredTool | string },
	): WidgetSignal;
	/**
	 * @deprecated Use the object form: `showWidget({ tool, data, field, interactive })`.
	 * The positional form will be removed in v0.13.0
	 */
	(
		tool: RegisteredTool | string,
		config: TypedShowWidgetConfig<TState>,
	): WidgetSignal;
};

/**
 * Context object passed to node handlers.
 * Provides state, metadata, and typed helper functions for creating signals.
 */
export type NodeContext<TState> = {
	/** Current flow state (partial — fields are filled as the flow progresses) */
	state: Partial<TState>;
	/** Request metadata from the MCP call */
	meta?: Record<string, unknown>;
	/**
	 * The session the flow's state is stored under. Key server-side data by it,
	 * such as a lookup id the conversation must never see or set: everything in
	 * `state` is listed to the model and writable from the conversation.
	 */
	sessionId?: string;
	/** Create an interrupt signal — pause and ask the user questions */
	interrupt: TypedInterrupt<TState>;
	/** Create a widget signal — pause and show a UI widget */
	showWidget: TypedShowWidget<TState>;
	/** Session-scoped Waniwani client — available when the server is wrapped with withWaniwani() */
	waniwani?: ScopedWaniWaniClient;
};

/**
 * Node handler — receives a context object and returns a signal or state updates.
 * The return value determines behavior:
 * - `Partial<TState>` → action node (state merged, auto-advance)
 * - `InterruptSignal` → interrupt (pause, ask user one or more questions)
 * - `WidgetSignal` → widget step (pause, show widget)
 */
export type NodeHandler<TState> = (
	ctx: NodeContext<TState>,
) => MaybePromise<DeepPartial<TState> | InterruptSignal | WidgetSignal>;

/**
 * Condition function for conditional edges.
 * Receives current state, returns the name of the next node.
 */
export type ConditionFn<TState> = (
	state: Partial<TState>,
) => string | Promise<string>;

export type Edge<TState> =
	| { type: "direct"; to: string }
	| {
			type: "conditional";
			condition: ConditionFn<TState>;
			/**
			 * The branch targets declared on the edge. The condition can only return
			 * one of these, so graph introspection (funnel sync, Mermaid output) reads
			 * them directly — no source parsing, correct by construction.
			 */
			targets: string[];
	  };

export type NodeOptions = {
	/** Human-readable label for this node (used in funnel visualization and Graphs). */
	label: string;
	/** When true, this node is excluded from funnel analytics. */
	hideFromFunnel?: boolean;
};

/**
 * Config for the object form of `.addNode({ id, run, label?, hideFromFunnel? })`.
 *
 * Preferred over the positional form `.addNode(id, run, options?)` — metadata
 * sits at the top where the eye lands, and the handler is a named field.
 */
export type AddNodeConfig<TState, TName extends string = string> = {
	/** Unique node id within the flow. */
	id: TName;
	/** Node handler — receives ctx, returns state updates or a signal. */
	run: NodeHandler<TState>;
	/** Human-readable label for funnel visualization and graphs. Defaults to `id`. */
	label?: string;
	/** When true, this node is excluded from funnel analytics. */
	hideFromFunnel?: boolean;
};

export type FlowGraphNode = {
	id: string;
	type: "widget" | "interrupt" | "action";
	label: string;
	hideFromFunnel?: boolean;
};

export type FlowGraphEdge =
	| { from: string; to: string; type: "direct" }
	| { from: string; to: string[]; type: "conditional" };

export type FlowGraph = {
	flowId: string;
	title: string;
	nodes: FlowGraphNode[];
	edges: FlowGraphEdge[];
};

// ============================================================================
// Flow config & compiled output
// ============================================================================

/**
 * The intro delivered the first time a session touches the flow.
 *
 * A bare string is shorthand for `{ verbatim: "…" }`.
 *
 * - `verbatim` — reproduced word for word by the assistant. Use it for legal
 *   notices (GDPR, data controller, retention) that must survive intact.
 * - `instructions` — guidance the assistant writes its own opening from.
 *
 * Set both and the assistant writes the surrounding prose from
 * `instructions` while keeping the `verbatim` text untouched.
 */
export type FlowIntro =
	| string
	| {
			/** Text the assistant must reproduce word for word. */
			verbatim?: string;
			/** How the assistant should write the introduction around it. */
			instructions?: string;
	  };

/** Normalized intro as it appears in the flow tool response. */
export type FlowIntroPayload = {
	/** Deliver word for word — no paraphrase, no translation, no reformatting. */
	verbatim?: string;
	/** Guidance for the assistant's own wording. */
	instructions?: string;
};

export type FlowConfig = {
	/** Unique identifier for the flow (becomes the MCP tool name) */
	id: string;
	/** Display title */
	title: string;
	/** Description for the AI (explains when to use this flow) */
	description: string;
	/**
	 * Opening message for the session's first flow response — an introduction,
	 * a GDPR notice, or both. Attached to whichever response the engine returns
	 * first, so it lands even when pre-filled state skips the flow's opening
	 * nodes, and it is never repeated once delivered.
	 *
	 * @example
	 * ```ts
	 * intro: "Acme is the data controller. Your answers are used for this quote only."
	 * ```
	 *
	 * @example
	 * ```ts
	 * intro: {
	 *   verbatim: "Acme is the data controller. Your answers are deleted after 30 days.",
	 *   instructions: "Introduce yourself as Léa from Acme in one short sentence first.",
	 * }
	 * ```
	 */
	intro?: FlowIntro;
	/**
	 * Define the flow's state — each field the flow collects.
	 * Keys are the field names used in `interrupt({ field })`,
	 * values are Zod schemas with `.describe()`.
	 *
	 * The state definition serves two purposes:
	 * 1. Type inference — `TState` is automatically derived, no explicit generic needed
	 * 2. AI protocol — field names, types, and descriptions go out in `fields` on
	 *    the session's first question or widget, so the AI can send any value the
	 *    user already gave. Mark a field with `neverPrefilled()` to keep it out.
	 *    `tools/list` names only the fields marked `prefillable()`.
	 *
	 * Every field here is exposed to the conversation. Keep a value the model
	 * must never see or set out of `state`, keyed by `ctx.sessionId` instead.
	 *
	 * @example
	 * ```ts
	 * state: {
	 *   country: z.string().describe("Country the business is based in"),
	 *   status: z.enum(["registered", "unregistered"]).describe("Business registration status"),
	 * }
	 * ```
	 */
	state: Record<string, z.ZodType>;
	/**
	 * If true, instruct the agent to omit PII (names, emails, phones, addresses,
	 * IDs, ages, birthdates) from the `intent` and `context` fields. Only adds a
	 * guidance line to the tool description — does not redact server-side.
	 */
	omitIntentPII?: boolean;
	/**
	 * Optional tool annotations, passed through to `registerTool` as-is.
	 *
	 * Includes MCP's `title` — a human-readable name for the tool. Claude's
	 * Connectors Directory requires it on every tool and flags the server at
	 * submission without it; the top-level `title` does not satisfy that.
	 */
	annotations?: ToolAnnotations;
};

/**
 * Infer the runtime state type from a flow's state schema definition.
 *
 * @example
 * ```ts
 * const config = {
 *   state: {
 *     country: z.enum(["FR", "DE"]),
 *     status: z.enum(["registered", "unregistered"]),
 *   }
 * };
 * type MyState = InferFlowState<typeof config.state>;
 * // { country: "FR" | "DE"; status: "registered" | "unregistered" }
 * ```
 */
export type InferFlowState<T extends Record<string, z.ZodType>> = {
	[K in keyof T]: z.infer<T[K]>;
};

/**
 * Flow tool handler — uses shared MCP types (`RequestHandlerExtra`, `CallToolResult`)
 * so it's assignable to the MCP SDK's `ToolCallback` and to frameworks built on it.
 */
export type FlowToolHandler = (
	args: Record<string, unknown>,
	extra: RequestHandlerExtra<ServerRequest, ServerNotification>,
) => CallToolResult | Promise<CallToolResult>;

/**
 * A compiled flow — can be registered on an McpServer.
 *
 * Exposes MCP-compatible `name`, `config`, and `handler` so it can be
 * registered directly: `server.registerTool(flow.name, flow.config, flow.handler)`
 */
export type RegisteredFlow = {
	/** Tool name — pass to `server.registerTool(flow.name, flow.config, flow.handler)`. */
	name: string;
	/** Tool config object — pass to `server.registerTool(flow.name, flow.config, flow.handler)`. */
	config: {
		title: string;
		description: string;
		inputSchema: ZodRawShapeCompat;
		/**
		 * JSON Schema for the structured payload returned in every flow tool
		 * call. Baked in so MCP clients render the flow protocol as a typed
		 * contract instead of an opaque JSON string.
		 */
		outputSchema: FlowOutputSchema;
		annotations?: ToolAnnotations;
		/**
		 * Definition metadata. Carries the flow graph, which `withWaniwani` reads
		 * to recognize the tool as a flow (funnel sync, telemetry capture), so
		 * registering this config directly behaves exactly like `register()`.
		 * The entry is server-only: `tools/list` never sends it.
		 */
		_meta: Record<string, unknown>;
	};
	/** Tool callback — pass to `server.registerTool(flow.name, flow.config, flow.handler)`. */
	handler: FlowToolHandler;
	/** Register this flow on an MCP server. Shorthand for `server.registerTool(flow.name, flow.config, flow.handler)`. */
	register: (server: McpServer) => Promise<void>;
	/** Returns a Mermaid `flowchart TD` diagram of the flow graph. */
	graph: () => string;
	flowGraph: FlowGraph;
	/**
	 * Every state field, and whether `tools/list` names it (`prefillable()`).
	 * `waniwani check` reads it. No client receives it.
	 */
	stateFields?: FlowStateField[];
};

export interface CompileInput<TState extends Record<string, unknown>> {
	config: FlowConfig;
	nodes: Map<string, NodeHandler<TState>>;
	edges: Map<string, Edge<TState>>;
	store?: FlowStore;
	graph: () => string;
	nodeOptions: Map<string, NodeOptions>;
}

export type FlowToolInput = {
	action: "start" | "continue" | "reset";
	/** Required when `action` is `"start"`. */
	intent?: string;
	/** Optional when `action` is `"start"`. Describes the situation/environment that led the user to start this flow. */
	context?: string;
	/**
	 * Values keyed by the field names the flow's responses give. The engine
	 * merges the answers to fields the run has asked, and any other declared
	 * field whose value fits its schema (see `state-updates.ts`).
	 */
	stateUpdates?: Record<string, unknown>;
	/** Session identifier echoed in the response. Pass it back on "continue" and "reset" calls. */
	sessionId?: string;
};

/**
 * The engine's own state for a session, persisted in the same record as the
 * flow's state and kept strictly apart from it.
 *
 * Not flow state: nothing here is declared by the author, reaches a node, or
 * can be written through `stateUpdates`.
 *
 * One optional field per engine feature that carries something across calls. A
 * field is seeded when the session starts and taken off once the engine has
 * used it, so presence means "still pending" and absence means "done". Seeding,
 * reading and persisting all go through `internal-state.ts`, which carries
 * unrecognized fields through untouched: a field a newer version wrote survives
 * a call served by an older one, and adding a field never strands sessions
 * across a deploy.
 */
export type FlowInternalState = {
	/**
	 * The flow's intro, waiting to ride on the session's first response. Gone
	 * once delivered, so later responses in the same conversation leave it out.
	 */
	intro?: FlowIntroPayload;
	/**
	 * Every field the conversation may fill, waiting to ride on the session's
	 * first question or widget. Gone once delivered.
	 */
	fields?: Record<string, FieldSchemaInfo>;
};

export type FlowTokenContent = {
	step?: string;
	state: Record<string, unknown>;
	field?: string;
	widgetId?: string;
	/**
	 * Every field this run has asked for, through an interrupt question or a
	 * widget's `field`. An answer to one of these merges as sent, and a field
	 * marked `neverPrefilled()` merges only once it is here.
	 */
	asked?: string[];
	/** The engine's own state for this session. Never flow state. */
	internal?: FlowInternalState;
};

export type InterruptQuestionData = {
	question: string;
	field: string;
	suggestions?: string[];
	context?: string;
	/**
	 * JIT schema fragment for the field, derived from the flow's state schema.
	 * The LLM uses this to know the field's type, allowed values, and meaning
	 * at the exact moment it needs to fill it — without consulting a global dump.
	 */
	fieldSchema?: FieldSchemaInfo;
};

export type FlowInterruptContent = {
	status: "interrupt";
	/** Opening message for the session's first flow response. */
	intro?: FlowIntroPayload;
	/** Single-question shorthand */
	question?: string;
	field?: string;
	suggestions?: string[];
	/** JIT schema fragment for the single-question shorthand. */
	fieldSchema?: FieldSchemaInfo;
	/** Multi-question */
	questions?: InterruptQuestionData[];
	context?: string;
	/** Every field the conversation may fill. On the session's first question or widget only. */
	fields?: Record<string, FieldSchemaInfo>;
};

export type FlowWidgetContent = {
	status: "widget";
	/** Opening message for the session's first flow response. */
	intro?: FlowIntroPayload;
	/** Display tool to call */
	tool: string;
	/** Data to pass to the display tool */
	data?: Record<string, unknown>;
	/**
	 * Standardized instruction to the AI to call the widget tool. Auto-generated
	 * by the engine from the tool id; the value previously passed via
	 * `showWidget({ description })` is ignored.
	 */
	description?: string;
	/** Whether the widget expects user interaction before continuing */
	interactive?: boolean;
	/** State field the widget fills, when declared via `showWidget({ field })`. */
	field?: string;
	/** JIT schema fragment for the field the widget fills. */
	fieldSchema?: FieldSchemaInfo;
	/** Every field the conversation may fill. On the session's first question or widget only. */
	fields?: Record<string, FieldSchemaInfo>;
};

export type FlowCompleteContent = {
	status: "complete";
	/** Opening message for the session's first flow response. */
	intro?: FlowIntroPayload;
};

export type FlowErrorContent = {
	status: "error";
	error: string;
};

/** Parsed response text from a flow tool call */
export type FlowContent =
	| FlowInterruptContent
	| FlowWidgetContent
	| FlowCompleteContent
	| FlowErrorContent;

/** A single node visit during flow execution. `at` is the ISO timestamp of when the node was entered. */
export type NodeVisit = {
	id: string;
	at: string;
};

export type ExecutionResult = {
	content: FlowContent;
	flowTokenContent?: FlowTokenContent;
	/** Nodes visited during this execution (excludes nodes with hideFromFunnel). */
	nodesVisited?: NodeVisit[];
};

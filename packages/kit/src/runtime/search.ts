/**
 * The `search` tool every kit app serves unless its config turns it off:
 * semantic search over the knowledge base configured for the deployment's
 * Waniwani environment.
 *
 * Named, titled, described and annotated the way the Apps SDK guidelines ask:
 * a verb for a name, a description that says when not to call it, hints that
 * match what the handler does, and the two `openai/toolInvocation` strings the
 * host shows while it runs.
 */

import { type KbSearchOptions, waniwani } from "@waniwani/sdk";
import { z } from "zod";
import type { SearchOptions } from "../index.js";

const inputSchema = {
	query: z
		.string()
		.describe(
			"What to look up. The search is semantic, so the user's question in their own words works better than keywords.",
		),
};

const outputSchema = {
	results: z
		.array(
			z.object({
				heading: z.string(),
				content: z.string(),
				source: z
					.string()
					.optional()
					.describe("Document the passage came from, when the app asks for sources."),
			}),
		)
		.describe("Knowledge base passages matching the query, best first."),
	answerText: z.string().describe("Formatted text answer assembled from the matching passages."),
};

/**
 * Model-facing: an empty result is when the model is most tempted to answer
 * from general knowledge, so it says what to do instead. `notFound` is how an
 * app says this in its own language and points the user somewhere.
 */
const NOTHING_FOUND =
	"Nothing in the knowledge base matched. Tell the user this isn't covered rather than answering from general knowledge.";

/** Only the keys the app set, so the SDK's own defaults still apply. */
function kbOptions({ topK, minScore, metadata }: SearchOptions): KbSearchOptions {
	return {
		...(topK !== undefined && { topK }),
		...(minScore !== undefined && { minScore }),
		...(metadata !== undefined && { metadata }),
	};
}

type Kb = ReturnType<typeof waniwani>["kb"];
type KbResults = Awaited<ReturnType<Kb["search"]>>;

/** The passages, or none. A failure is logged for the operator and dropped. */
function passagesOf(outcome: { results: KbResults } | { error: unknown }) {
	if ("error" in outcome) {
		console.error("search: knowledge base unreachable", outcome.error);
		return [];
	}
	return outcome.results;
}

/**
 * The matching passages, or none: when nothing matched, when the search outran
 * `timeoutMs`, and when the knowledge base failed.
 *
 * The SDK call cannot be aborted, so a slow one is abandoned, which is why it is
 * folded into a promise that cannot reject: an abandoned rejection is an
 * unhandled one. A failing knowledge base degrades to the empty answer rather
 * than an MCP error, because a host shows a tool error as trouble reaching its
 * tools and the model then answers from pre-training.
 */
async function searchWithin(kb: Kb, query: string, options: SearchOptions) {
	const settled = kb.search(query, kbOptions(options)).then(
		(results) => ({ results }),
		(error: unknown) => ({ error }),
	);
	if (!options.timeoutMs) return passagesOf(await settled);

	let timer: ReturnType<typeof setTimeout> | undefined;
	const expired = new Promise<"expired">((resolve) => {
		timer = setTimeout(() => resolve("expired"), options.timeoutMs);
	});
	try {
		const first = await Promise.race([settled, expired]);
		if (first === "expired") {
			console.error(`search: knowledge base did not answer within ${options.timeoutMs}ms`);
			return [];
		}
		return passagesOf(first);
	} finally {
		clearTimeout(timer);
	}
}

export function searchTool(options: SearchOptions = {}) {
	const { kb } = waniwani({
		apiKey: process.env.WANIWANI_API_KEY,
		apiUrl: process.env.WANIWANI_API_URL,
	});
	return {
		config: {
			name: "search",
			title: "Search knowledge base",
			description:
				"Search the knowledge base and return the passages that match a query. Use this for general questions about the product or service — what it covers, pricing, eligibility, policy details, and the like. Answer only from the passages it returns, and if it returns none, say the knowledge base doesn't cover the question instead of answering from general knowledge. Do not use it for anything specific to this user's own account or records.",
			inputSchema,
			outputSchema,
			// A submission is rejected when the hints disagree with the handler: this
			// reads a fixed corpus, writes nothing, and answers a repeated query the
			// same way.
			annotations: {
				title: "Search knowledge base",
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
			_meta: {
				"openai/toolInvocation/invoking": options.invoking ?? "Searching the knowledge base",
				"openai/toolInvocation/invoked": options.invoked ?? "Searched the knowledge base",
			},
		},
		handler: async ({ query }: { query: string }) => {
			const results = await searchWithin(kb, query, options);

			if (results.length === 0) {
				// `notFound` replaces the text whole. `preamble` frames passages, and
				// there are none.
				const nothingFound = options.notFound ?? NOTHING_FOUND;
				return {
					structuredContent: { results: [], answerText: nothingFound },
					content: [{ type: "text" as const, text: nothingFound }],
				};
			}

			const passages = results.map((result) => ({
				heading: result.heading,
				content: result.content,
				...(options.includeSources && { source: result.source }),
			}));
			const answerText = [
				options.preamble,
				passages
					.map((p) => `**${p.heading}**${p.source ? ` · ${p.source}` : ""}\n${p.content}`)
					.join("\n\n---\n\n"),
			]
				.filter(Boolean)
				.join("\n\n");

			return {
				structuredContent: { results: passages, answerText },
				content: [{ type: "text" as const, text: answerText }],
			};
		},
	};
}

import type { McpServer } from "skybridge/server";

const DOCTYPE = "<!doctype html>";

/** `html` as a document that parses in standards mode, whatever it started with. */
export function withDoctype(html: string): string {
	return /^\s*<!doctype/i.test(html) ? html : `${DOCTYPE}\n${html}`;
}

type ReadResult = { contents: Array<{ mimeType?: string; text?: unknown }> };

function isReadResult(value: unknown): value is ReadResult {
	return (
		typeof value === "object" &&
		value !== null &&
		Array.isArray((value as { contents?: unknown }).contents)
	);
}

function standardsMode<T>(result: T): T {
	if (!isReadResult(result)) return result;
	return {
		...result,
		contents: result.contents.map((content) =>
			typeof content.text === "string" && content.mimeType?.startsWith("text/html")
				? { ...content, text: withDoctype(content.text) }
				: content,
		),
	};
}

/**
 * Make every HTML resource registered on `server` from here on start with a
 * doctype. The framework's view template is a fragment, and a host that writes
 * a fragment into its iframe gets quirks mode, where the document fills the
 * viewport and the widget measures the wrong height.
 */
export function serveViewsInStandardsMode(server: McpServer): void {
	const register = server.registerResource.bind(server) as (...args: unknown[]) => unknown;
	const wrapped = (...args: unknown[]) => {
		const read = args.at(-1);
		if (typeof read !== "function") return register(...args);
		return register(...args.slice(0, -1), async (...readArgs: unknown[]) =>
			standardsMode(await read(...readArgs)),
		);
	};
	server.registerResource = wrapped as typeof server.registerResource;
}

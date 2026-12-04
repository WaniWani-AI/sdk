/**
 * `skybridge/web`, as the kit's Vite plugin resolves it in a widget bundle.
 * Every name 1.x widget code could import from it is either served by the kit's
 * runtime or on the list of names that are gone, which the migration skill
 * names. A name on neither list would fail a build with no explanation.
 */

import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

/**
 * The module's exports, read in a child process: loading the widget runtime
 * into the shared test process changes globals other packages' tests rely on.
 */
function readExports(): Record<string, unknown> {
	const module = join(import.meta.dir, "..", "src", "web", "skybridge.ts");
	const script = `const m = await import(${JSON.stringify(module)}); console.log(JSON.stringify(Object.fromEntries(Object.entries(m).map(([k, v]) => [k, typeof v === "function" ? "function" : v]))));`;
	const result = spawnSync("bun", ["-e", script], { encoding: "utf-8" });
	if (result.status !== 0) throw new Error(result.stderr);
	return JSON.parse(result.stdout.trim().split("\n").at(-1) as string);
}

const compat = readExports() as Record<string, unknown> & { GONE: string[] };

/** The runtime exports of `skybridge/web` 1.4.1, the version kit 1.x shipped. */
const ONE_X = [
	"AppsSdkBridge",
	"DataLLM",
	"McpAppBridge",
	"NotSupportedError",
	"SET_GLOBALS_EVENT_TYPE",
	"SetGlobalsEvent",
	"TOOL_RESPONSE_EVENT_TYPE",
	"VIEW_CONTEXT_KEY",
	"createStore",
	"generateHelpers",
	"getAdaptor",
	"mountView",
	"useAppsSdkContext",
	"useCallTool",
	"useDisplayMode",
	"useDownload",
	"useFiles",
	"useHostContext",
	"useHostInfo",
	"useLayout",
	"useMcpAppContext",
	"useOpenExternal",
	"useRegisterViewTool",
	"useRequestClose",
	"useRequestModal",
	"useRequestSize",
	"useSendFollowUpMessage",
	"useSetOpenInAppUrl",
	"useToolInfo",
	"useUser",
	"useViewState",
];

describe("skybridge/web compatibility", () => {
	test("the event and context names keep their 1.x values", () => {
		expect(compat.SET_GLOBALS_EVENT_TYPE).toBe("openai:set_globals");
		expect(compat.TOOL_RESPONSE_EVENT_TYPE).toBe("openai:tool_response");
		expect(compat.VIEW_CONTEXT_KEY).toBe("__view_context");
	});

	test("every 1.x name is served or listed as gone", () => {
		const served = new Set(Object.keys(compat).filter((name) => name !== "GONE"));
		const gone = new Set(compat.GONE);
		for (const name of ONE_X) {
			expect(served.has(name) || gone.has(name)).toBe(true);
		}
		for (const name of gone) {
			expect(served.has(name)).toBe(false);
		}
	});
});

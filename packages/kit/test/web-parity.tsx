#!/usr/bin/env bun
/**
 * Record what `@waniwani/kit/web` does inside a host's frame, and compare two
 * recordings.
 *
 *   bun packages/kit/test/web-parity.tsx record mcp-apps out.json [waniwani-module]
 *   bun packages/kit/test/web-parity.tsx record openai out.json [waniwani-module]
 *   bun packages/kit/test/web-parity.tsx diff before.json after.json
 *
 * A fake host stands in for the parent frame. It answers the MCP Apps requests
 * the widget sends, pushes the tool input, the tool result and a host context
 * change, and records every message. In `openai` mode it also installs a fake
 * `window.openai`, the way ChatGPT does, and records each call made on it.
 *
 * A probe component calls every hook the package exports, and the script
 * records what each hook returns after each host event and after each action.
 * `waniwani-module` is where `useWaniwani` is imported from: the SDK's adapter
 * for kit 1.x, the kit itself from 2.0.
 */

/* biome-ignore-all lint/suspicious/noExplicitAny: a recording of untyped wire traffic */

import { readFileSync, writeFileSync } from "node:fs";
import { Window } from "happy-dom";

const [command, mode, out, waniwaniModule = "@waniwani/kit/web"] = process.argv.slice(2);

if (command === "diff") {
	const before = JSON.parse(readFileSync(mode as string, "utf-8"));
	const after = JSON.parse(readFileSync(out as string, "utf-8"));
	const differences: string[] = [];
	const walk = (a: unknown, b: unknown, path: string) => {
		if (JSON.stringify(a) === JSON.stringify(b)) return;
		const isObject = (v: unknown) => v !== null && typeof v === "object";
		if (isObject(a) && isObject(b) && Array.isArray(a) === Array.isArray(b)) {
			for (const key of new Set([...Object.keys(a as object), ...Object.keys(b as object)])) {
				walk((a as any)[key], (b as any)[key], `${path}/${key}`);
			}
			return;
		}
		differences.push(`${path}\n  before: ${JSON.stringify(a)}\n  after:  ${JSON.stringify(b)}`);
	};
	walk(before, after, "");
	if (differences.length === 0) {
		console.log("no differences");
		process.exit(0);
	}
	console.log(differences.join("\n\n"));
	console.log(`\n${differences.length} difference(s)`);
	process.exit(1);
}

if (command !== "record" || (mode !== "mcp-apps" && mode !== "openai") || !out) {
	throw new Error("usage: web-parity.tsx record mcp-apps|openai <out.json> [waniwani-module]");
}

// ------------------------------------------------------------------ the page

const SERVER_URL = "https://app.example.com";
const win = new Window({ url: `${SERVER_URL}/frame` });
const globals = win as unknown as Record<string, unknown>;
for (const key of [
	"window",
	"document",
	"navigator",
	"localStorage",
	"location",
	"HTMLElement",
	"Element",
	"Node",
	"Text",
	"Event",
	"CustomEvent",
	"MessageEvent",
	"KeyboardEvent",
	"MouseEvent",
	"MutationObserver",
	"ResizeObserver",
	"getComputedStyle",
	"requestAnimationFrame",
	"cancelAnimationFrame",
]) {
	(globalThis as any)[key] = key === "window" ? win : globals[key];
}
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = false;
document.body.innerHTML = '<div id="root"></div>';

// What the served HTML sets before the bundle runs.
(win as any).skybridge = { hostType: "mcp-app", serverUrl: SERVER_URL };

// ------------------------------------------------------------------ the host

type Entry = Record<string, unknown>;
const log: Entry[] = [];
let phase = "mount";

const hostContext = {
	theme: "dark",
	locale: "fr_FR",
	displayMode: "inline",
	availableDisplayModes: ["inline", "fullscreen", "pip"],
	containerDimensions: { maxHeight: 640 },
	platform: "web",
	deviceCapabilities: { touch: false, hover: true },
	safeAreaInsets: { top: 1, right: 2, bottom: 3, left: 4 },
};

const parent = {
	postMessage(message: any) {
		const copy = JSON.parse(JSON.stringify(message));
		log.push({ phase, from: "widget", message: copy });
		if (copy.id === undefined) return;
		const reply = (result: unknown) =>
			queueMicrotask(() => deliver({ jsonrpc: "2.0", id: copy.id, result }));
		switch (copy.method) {
			case "ui/initialize":
				reply({
					protocolVersion: copy.params.protocolVersion,
					hostInfo: { name: "fake-host", version: "1.0.0" },
					hostCapabilities: {
						openLinks: {},
						serverTools: {},
						downloadFile: {},
						updateModelContext: { text: {}, structuredContent: {} },
						message: { text: {} },
					},
					hostContext,
				});
				return;
			case "tools/call":
				reply({
					content: [{ type: "text", text: "called" }],
					structuredContent: { echoed: copy.params.arguments ?? null },
					_meta: { "test/meta": 1 },
				});
				return;
			case "ui/request-display-mode":
				reply({ mode: copy.params.mode });
				return;
			default:
				reply({});
		}
	},
};

function deliver(message: unknown) {
	const event = new (win as any).MessageEvent("message", { data: message, source: parent });
	// happy-dom keeps no `source` from the init dictionary on every version.
	if (event.source !== parent) Object.defineProperty(event, "source", { value: parent });
	win.dispatchEvent(event);
}

function notify(method: string, params: unknown) {
	log.push({ phase, from: "host", message: { method, params } });
	deliver({ jsonrpc: "2.0", method, params });
}

Object.defineProperty(win, "parent", { value: parent, configurable: true });

// ChatGPT's `window.openai`: data as properties, actions as methods. Each call
// is recorded, and `set_globals` is what ChatGPT dispatches when a value moves.
const openai: Record<string, any> = {
	toolInput: { from: "openai" },
	toolOutput: null,
	toolResponseMetadata: null,
	widgetState: null,
	view: { mode: "inline" },
	displayMode: "inline",
	theme: "dark",
	locale: "fr-FR",
};
for (const method of [
	"callTool",
	"sendFollowUpMessage",
	"openExternal",
	"requestDisplayMode",
	"requestClose",
	"requestModal",
	"setOpenInAppUrl",
	"uploadFile",
	"getFileDownloadUrl",
	"selectFiles",
	"notifyIntrinsicHeight",
]) {
	openai[method] = (...args: unknown[]) => {
		log.push({ phase, from: "widget", openai: method, args: JSON.parse(JSON.stringify(args)) });
		if (method === "uploadFile")
			return Promise.resolve({ fileId: "file-1", mimeType: "image/png" });
		if (method === "selectFiles")
			return Promise.resolve([{ fileId: "file-2", mimeType: "image/png" }]);
		if (method === "getFileDownloadUrl") return Promise.resolve({ downloadUrl: "https://files/1" });
		return Promise.resolve(undefined);
	};
}
openai.setWidgetState = (state: unknown) => {
	log.push({
		phase,
		from: "widget",
		openai: "setWidgetState",
		args: JSON.parse(JSON.stringify([state])),
	});
	openai.widgetState = state;
	win.dispatchEvent(
		new (win as any).CustomEvent("openai:set_globals", {
			detail: { globals: { widgetState: state } },
		}),
	);
	return Promise.resolve();
};
if (mode === "openai") (win as any).openai = openai;

// ------------------------------------------------------------------ the probe

const React = await import("react");
const web: any = await import("@waniwani/kit/web");
const { useWaniwani } = (await import(waniwaniModule)) as any;
const widget = web.defineWidget({ title: "Probe", description: "probe", data: {} });

const values: Record<string, unknown> = {};
const actions: Record<string, any> = {};

function Probe() {
	values.useWidget = web.useWidget(widget);
	const [state, setState] = web.useWidgetState({ count: 0 });
	values.useWidgetState = state;
	values.useLayout = web.useLayout();
	values.useUser = web.useUser();
	const [displayMode, setDisplayMode] = web.useDisplayMode();
	values.useDisplayMode = displayMode;
	const modal = web.useRequestModal();
	values.useRequestModal = { isOpen: modal.isOpen, params: modal.params };
	const call = web.useCallTool("echo");
	values.useCallTool = { status: call.status, data: call.data, error: call.error?.message };
	const wani = useWaniwani();
	values.useWaniwani = { keys: Object.keys(wani).sort(), sessionId: wani.sessionId ?? null };

	Object.assign(actions, {
		setState,
		setDisplayMode,
		modal,
		call,
		send: web.useSendFollowUpMessage(),
		open: web.useOpenExternal(),
		close: web.useRequestClose(),
		size: web.useRequestSize(),
		download: web.useDownload(),
		files: web.useFiles(),
		openInApp: web.useSetOpenInAppUrl(),
	});
	return React.createElement("p", null, "probe");
}

const settle = () => new Promise((done) => setTimeout(done, 30));
const snapshots: Record<string, unknown> = {};
const snap = (label: string) => {
	snapshots[label] = JSON.parse(JSON.stringify(values));
};
const attempt = async (label: string, run: () => unknown) => {
	phase = label;
	let outcome: unknown;
	try {
		const value = await run();
		outcome = { ok: value === undefined ? null : JSON.parse(JSON.stringify(value)) };
	} catch (error) {
		outcome = { error: error instanceof Error ? `${error.name}: ${error.message}` : String(error) };
	}
	await settle();
	snapshots[label] = { outcome, values: JSON.parse(JSON.stringify(values)) };
};

web.mountView(React.createElement(Probe));
await settle();
snap("mounted");

phase = "tool-input";
notify("ui/notifications/tool-input", { arguments: { amount: 1 } });
await settle();
snap("tool-input");

phase = "tool-result";
notify("ui/notifications/tool-result", {
	content: [{ type: "text", text: "done" }],
	structuredContent: { amount: 2 },
	_meta: {
		viewUUID: "view-1",
		"waniwani/widget": { endpoint: "https://events.example.com", sessionId: "session-1" },
	},
});
await settle();
snap("tool-result");

phase = "host-context";
notify("ui/notifications/host-context-changed", {
	theme: "light",
	locale: "en_us",
	displayMode: "fullscreen",
	containerDimensions: { maxHeight: 900 },
});
await settle();
snap("host-context");

await attempt("send", () => actions.send("hello", { scrollToBottom: false }));
await attempt("open", () => actions.open("https://example.com/x", { redirectUrl: false }));
await attempt("state set", () => actions.setState({ count: 1 }));
await attempt("state update", () =>
	actions.setState((prev: any) => ({ ...prev, count: prev.count + 1 })),
);
await attempt("display mode", () => actions.setDisplayMode("pip"));
await attempt("close", () => actions.close());
await attempt("size", () => actions.size({ height: 300 }));
await attempt("download", () =>
	actions.download.download({
		contents: [{ type: "resource", resource: { uri: "file:///a.txt", text: "a" } }],
	}),
);
await attempt("call tool", () => actions.call.callToolAsync({ q: 1 }));
await attempt("upload", () =>
	actions.files.upload(new (win as any).File(["x"], "x.png", { type: "image/png" })),
);
await attempt("download url", () => actions.files.getDownloadUrl({ fileId: "file-1" }));
await attempt("select files", () => actions.files.selectFiles());
await attempt("open in app", () => actions.openInApp("  https://example.com/app  "));
await attempt("modal open", () => actions.modal.open({ params: { id: 7 } }));

// A second result with a new view id: the stored state for it is restored.
phase = "second result";
notify("ui/notifications/tool-result", {
	content: [],
	structuredContent: { amount: 3 },
	_meta: { viewUUID: "view-2" },
});
await settle();
snap("second result");

const storage: Record<string, string> = {};
for (let i = 0; i < localStorage.length; i++) {
	const key = localStorage.key(i) as string;
	storage[key.replace(/:\d+:/, ":<TIME>:")] = localStorage.getItem(key) as string;
}

const recording = JSON.parse(
	JSON.stringify({ log, snapshots, storage })
		.replace(/"version":"\d+\.\d+\.\d+[^"]*"/g, '"version":"<V>"')
		.replace(/"lastModified":\d+/g, '"lastModified":"<TIME>"'),
);
writeFileSync(out, `${JSON.stringify(recording, null, 2)}\n`);
console.log(`recorded ${out}`);
process.exit(0);

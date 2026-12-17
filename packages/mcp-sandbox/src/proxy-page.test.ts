import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import {
	INNER_FRAME_SANDBOX_TOKENS,
	PROXY_PAGE_HTML,
	PROXY_READY_METHOD,
	PROXY_SCRIPT,
	RESOURCE_READY_METHOD,
} from "./proxy-page";

const READY = "ui/notifications/sandbox-proxy-ready";
const RESOURCE_READY = "ui/notifications/sandbox-resource-ready";
const ALLOWED_INNER_TOKENS = ["allow-scripts", "allow-forms"];

type Posted = { data: unknown; targetOrigin: unknown };
type MessageListener = (event: { source: unknown; data: unknown }) => void;

type FakeFrame = {
	attributes: Map<string, string>;
	srcdoc: string;
	contentWindow: {
		posted: Posted[];
		postMessage: (d: unknown, o: unknown) => void;
	};
	setAttribute: (name: string, value: string) => void;
};

function fakeWindowObject() {
	const posted: Posted[] = [];
	return {
		posted,
		postMessage: (data: unknown, targetOrigin: unknown) => {
			posted.push({ data, targetOrigin });
		},
	};
}

/**
 * Runs the proxy page script against a hand-made `window`, `document` and
 * `setTimeout`, so each event the page reacts to is delivered by the test.
 */
function bootProxyPage() {
	const parent = fakeWindowObject();
	const listeners: MessageListener[] = [];
	const timers: Array<{ fn: () => void; ms: unknown }> = [];
	const frames: FakeFrame[] = [];
	const appended: FakeFrame[] = [];

	const window = {
		parent,
		addEventListener: (type: string, fn: MessageListener) => {
			if (type === "message") {
				listeners.push(fn);
			}
		},
	};
	const document = {
		createElement: (tag: string) => {
			if (tag !== "iframe") {
				throw new Error(`unexpected element ${tag}`);
			}
			const frame: FakeFrame = {
				attributes: new Map(),
				srcdoc: "",
				contentWindow: fakeWindowObject(),
				setAttribute(name, value) {
					this.attributes.set(name, String(value));
				},
			};
			frames.push(frame);
			return frame;
		},
		body: {
			appendChild: (frame: FakeFrame) => {
				appended.push(frame);
			},
		},
	};
	const setTimeout = (fn: () => void, ms: unknown) => {
		timers.push({ fn, ms });
		return timers.length;
	};

	new Function("window", "document", "setTimeout", PROXY_SCRIPT)(
		window,
		document,
		setTimeout,
	);

	const deliver = (source: unknown, data: unknown) => {
		for (const listener of listeners) {
			listener({ source, data });
		}
	};

	const runTimers = (count: number) => {
		for (let i = 0; i < count; i++) {
			const next = timers.shift();
			if (!next) {
				return;
			}
			next.fn();
		}
	};

	const announcements = () =>
		parent.posted.filter(
			(p) =>
				typeof p.data === "object" &&
				p.data !== null &&
				Reflect.get(p.data, "method") === READY,
		);

	return {
		parent,
		frames,
		appended,
		timers,
		deliver,
		runTimers,
		announcements,
		fromParent: (data: unknown) => deliver(parent, data),
	};
}

function resourceReady(params: Record<string, unknown>) {
	return { jsonrpc: "2.0", method: RESOURCE_READY, params };
}

function tokensOf(sandbox: string | undefined): string[] {
	return (sandbox ?? "")
		.split(/\s+/)
		.filter((token) => token.length > 0)
		.map((token) => token.toLowerCase());
}

describe("proxy page constants", () => {
	test("the method names are the ones the chat host speaks", () => {
		expect(PROXY_READY_METHOD).toBe(READY);
		expect(RESOURCE_READY_METHOD).toBe(RESOURCE_READY);
	});

	test("the inner frame tokens are exactly allow-scripts and allow-forms", () => {
		expect([...INNER_FRAME_SANDBOX_TOKENS].sort()).toEqual(
			[...ALLOWED_INNER_TOKENS].sort(),
		);
	});

	test("the page HTML carries the proxy script inline", () => {
		expect(PROXY_PAGE_HTML).toStartWith("<!DOCTYPE html>");
		expect(PROXY_PAGE_HTML).toContain(`<script>${PROXY_SCRIPT}</script>`);
	});
});

describe("proxy page: the ready announcement", () => {
	test("announces itself to its parent as soon as it runs", () => {
		const page = bootProxyPage();
		const sent = page.announcements();
		expect(sent).toHaveLength(1);
		expect(sent[0].data).toMatchObject({ jsonrpc: "2.0", method: READY });
	});

	test("repeats the announcement every 100 ms", () => {
		const page = bootProxyPage();
		expect(page.timers).toHaveLength(1);
		expect(page.timers[0].ms).toBe(100);
		page.runTimers(1);
		expect(page.announcements()).toHaveLength(2);
	});

	test("announces 49 times after 48 repeats, then keeps going", () => {
		const page = bootProxyPage();
		page.runTimers(48);
		expect(page.announcements()).toHaveLength(49);
		page.runTimers(1);
		expect(page.announcements()).toHaveLength(50);
	});

	test("stops at 50 announcements, never a 51st", () => {
		const page = bootProxyPage();
		page.runTimers(200);
		expect(page.announcements()).toHaveLength(50);
		expect(page.timers).toHaveLength(0);
	});

	test("stops announcing once the widget is written", () => {
		const page = bootProxyPage();
		page.runTimers(2);
		expect(page.announcements()).toHaveLength(3);
		page.fromParent(
			resourceReady({ html: "<p>w</p>", sandbox: "allow-scripts allow-forms" }),
		);
		page.runTimers(100);
		expect(page.announcements()).toHaveLength(3);
	});
});

describe("proxy page: writing the widget", () => {
	test("writes the HTML into one inner srcdoc frame with the asked tokens", () => {
		const page = bootProxyPage();
		page.fromParent(
			resourceReady({
				html: "<!doctype html><html><body>hello</body></html>",
				sandbox: "allow-scripts allow-forms",
			}),
		);
		expect(page.appended).toHaveLength(1);
		const frame = page.appended[0];
		expect(frame.srcdoc).toContain("hello");
		expect(tokensOf(frame.attributes.get("sandbox")).sort()).toEqual([
			"allow-forms",
			"allow-scripts",
		]);
	});

	for (const requested of [
		"allow-scripts allow-same-origin allow-forms",
		"allow-same-origin",
		"allow-scripts ALLOW-SAME-ORIGIN allow-forms",
		"allow-scripts\tallow-same-origin",
		"allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-top-navigation allow-modals",
		"  allow-scripts   allow-same-origin  ",
	]) {
		test(`keeps only allow-scripts and allow-forms when the parent asks "${requested}"`, () => {
			const page = bootProxyPage();
			page.fromParent(resourceReady({ html: "<p>w</p>", sandbox: requested }));
			expect(page.appended).toHaveLength(1);
			const sandbox = page.appended[0].attributes.get("sandbox");
			expect(sandbox).toBeDefined();
			for (const token of tokensOf(sandbox)) {
				expect(ALLOWED_INNER_TOKENS).toContain(token);
			}
			expect(tokensOf(sandbox)).not.toContain("allow-same-origin");
		});
	}

	const oddSandboxes: ReadonlyArray<readonly [string, unknown]> = [
		["absent", undefined],
		["null", null],
		["an array", ["allow-scripts", "allow-same-origin"]],
		["a number", 7],
		["empty", ""],
	];
	for (const [label, sandbox] of oddSandboxes) {
		test(`the inner frame never gets allow-same-origin when sandbox is ${label}`, () => {
			const page = bootProxyPage();
			const params: Record<string, unknown> = { html: "<p>w</p>" };
			if (sandbox !== undefined) {
				params.sandbox = sandbox;
			}
			page.fromParent(resourceReady(params));
			expect(page.appended).toHaveLength(1);
			const attribute = page.appended[0].attributes.get("sandbox");
			expect(attribute).toBeDefined();
			for (const token of tokensOf(attribute)) {
				expect(ALLOWED_INNER_TOKENS).toContain(token);
			}
		});
	}

	test("a second resource-ready is ignored: one frame, first HTML kept", () => {
		const page = bootProxyPage();
		page.fromParent(
			resourceReady({ html: "<p>first</p>", sandbox: "allow-scripts" }),
		);
		page.fromParent(
			resourceReady({
				html: "<p>second</p>",
				sandbox: "allow-scripts allow-same-origin",
			}),
		);
		expect(page.frames).toHaveLength(1);
		expect(page.appended).toHaveLength(1);
		expect(page.appended[0].srcdoc).toContain("first");
		expect(page.appended[0].srcdoc).not.toContain("second");
		expect(tokensOf(page.appended[0].attributes.get("sandbox"))).not.toContain(
			"allow-same-origin",
		);
	});

	test("the second resource-ready is not relayed to the widget either", () => {
		const page = bootProxyPage();
		page.fromParent(resourceReady({ html: "<p>first</p>" }));
		page.fromParent(resourceReady({ html: "<p>second</p>" }));
		expect(page.appended[0].contentWindow.posted).toHaveLength(0);
	});

	test("a resource-ready from a window that is not the parent writes nothing", () => {
		const page = bootProxyPage();
		const stranger = fakeWindowObject();
		page.deliver(stranger, resourceReady({ html: "<p>evil</p>" }));
		page.deliver(null, resourceReady({ html: "<p>evil</p>" }));
		expect(page.frames).toHaveLength(0);
		expect(page.appended).toHaveLength(0);
		page.fromParent(resourceReady({ html: "<p>real</p>" }));
		expect(page.appended).toHaveLength(1);
		expect(page.appended[0].srcdoc).toContain("real");
	});

	test("a parent message with another method writes nothing", () => {
		const page = bootProxyPage();
		page.fromParent({ jsonrpc: "2.0", method: READY, params: {} });
		page.fromParent({ jsonrpc: "2.0", id: 1, method: "ui/initialize" });
		page.fromParent(null);
		page.fromParent("sandbox-resource-ready");
		expect(page.appended).toHaveLength(0);
	});
});

describe("proxy page: the csp parameter", () => {
	const csp = "default-src 'none'; script-src 'unsafe-inline'";

	function cspMetaIndex(srcdoc: string): number {
		return srcdoc.search(/<meta http-equiv="Content-Security-Policy"/i);
	}

	test("a csp lands in a meta tag inside the head", () => {
		const page = bootProxyPage();
		page.fromParent(
			resourceReady({
				html: "<!doctype html><html><head><title>t</title></head><body>x</body></html>",
				csp,
			}),
		);
		const srcdoc = page.appended[0].srcdoc;
		const meta = cspMetaIndex(srcdoc);
		expect(meta).toBeGreaterThan(srcdoc.indexOf("<head>"));
		expect(meta).toBeLessThan(srcdoc.indexOf("</head>"));
	});

	test("a csp with a double quote cannot break out of the meta attribute", () => {
		const page = bootProxyPage();
		page.fromParent(
			resourceReady({
				html: "<html><head></head><body>x</body></html>",
				csp: `default-src 'none'"><script>alert(1)</script>`,
			}),
		);
		const parsed = new Window().document;
		parsed.write(page.appended[0].srcdoc);
		const meta = parsed.querySelector(
			'meta[http-equiv="Content-Security-Policy"]',
		);
		expect(meta?.getAttribute("content")).toBe(
			`default-src 'none'"><script>alert(1)</script>`,
		);
		expect(parsed.querySelectorAll("script")).toHaveLength(0);
	});

	test("a widget with a <header> but no <head> still gets the csp before its body", () => {
		const page = bootProxyPage();
		const html =
			"<!doctype html><body><header>Title</header><main>x</main></body>";
		page.fromParent(resourceReady({ html, csp }));
		const srcdoc = page.appended[0].srcdoc;
		const meta = cspMetaIndex(srcdoc);
		expect(meta).toBeGreaterThanOrEqual(0);
		expect(meta).toBeLessThan(srcdoc.indexOf("<body"));
	});

	test("without a csp the HTML is written untouched", () => {
		const html = "<html><head></head><body>x</body></html>";
		for (const value of [undefined, ""]) {
			const page = bootProxyPage();
			page.fromParent(resourceReady({ html, csp: value }));
			expect(page.appended[0].srcdoc).toBe(html);
		}
	});
});

describe("proxy page: the relay", () => {
	function loadedPage() {
		const page = bootProxyPage();
		page.fromParent(resourceReady({ html: "<p>w</p>" }));
		const inner = page.appended[0].contentWindow;
		page.parent.posted.length = 0;
		return { page, inner };
	}

	test("a message from the parent reaches the widget unchanged", () => {
		const { page, inner } = loadedPage();
		const message = {
			jsonrpc: "2.0",
			method: "ui/notifications/tool-result",
			params: { content: [{ type: "text", text: "ok" }] },
		};
		page.fromParent(message);
		expect(inner.posted).toHaveLength(1);
		expect(inner.posted[0].data).toEqual(message);
	});

	test("a message from the widget reaches the parent unchanged", () => {
		const { page, inner } = loadedPage();
		const message = { jsonrpc: "2.0", id: 3, method: "tools/call" };
		page.deliver(inner, message);
		expect(page.parent.posted).toHaveLength(1);
		expect(page.parent.posted[0].data).toEqual(message);
	});

	test("a message from any other window is relayed nowhere", () => {
		const { page, inner } = loadedPage();
		page.deliver(fakeWindowObject(), {
			jsonrpc: "2.0",
			id: 9,
			method: "ui/message",
		});
		expect(page.parent.posted).toHaveLength(0);
		expect(inner.posted).toHaveLength(0);
	});
});

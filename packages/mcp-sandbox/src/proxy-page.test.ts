import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import {
	FRAME_PAGE_HTML,
	FRAME_PAGE_PATH,
	FRAME_READY_METHOD,
	FRAME_SCRIPT,
	FRAME_WRITE_METHOD,
	INNER_FRAME_SANDBOX_TOKENS,
	MAX_DOMAINS_PER_DIRECTIVE,
	PROXY_PAGE_HTML,
	PROXY_READY_METHOD,
	PROXY_SCRIPT,
	PROXY_STYLE,
	RESOURCE_READY_METHOD,
} from "./proxy-page";

const READY = "ui/notifications/sandbox-proxy-ready";
const RESOURCE_READY = "ui/notifications/sandbox-resource-ready";
const FRAME_READY = "waniwani/sandbox-frame-ready";
const FRAME_WRITE = "waniwani/sandbox-frame-write";
const ALLOWED_INNER_TOKENS = ["allow-scripts", "allow-forms"];
const SANDBOX_ORIGIN = "https://sandbox.example.test";
const PROXY_URL = `${SANDBOX_ORIGIN}/proxy`;
const FRAME_URL = `${SANDBOX_ORIGIN}/frame`;

type Posted = { data: unknown; targetOrigin: unknown };
type MessageEventLike = { source: unknown; data: unknown; origin: string };
type MessageListener = (event: MessageEventLike) => void;

type FakeWindow = {
	posted: Posted[];
	postMessage: (data: unknown, targetOrigin: unknown) => void;
	forward: ((data: unknown, targetOrigin: unknown) => void) | null;
};

function fakeWindowObject(): FakeWindow {
	const win: FakeWindow = {
		posted: [],
		forward: null,
		postMessage: (data, targetOrigin) => {
			win.posted.push({ data, targetOrigin });
			if (win.forward) {
				win.forward(data, targetOrigin);
			}
		},
	};
	return win;
}

function methodOf(data: unknown): unknown {
	if (typeof data !== "object" || data === null) {
		return undefined;
	}
	return Reflect.get(data, "method");
}

function htmlOf(data: unknown): unknown {
	if (typeof data !== "object" || data === null) {
		return undefined;
	}
	const params = Reflect.get(data, "params");
	if (typeof params !== "object" || params === null) {
		return undefined;
	}
	return Reflect.get(params, "html");
}

class FakeFrame {
	attributes = new Map<string, string>();
	srcAssignments: string[] = [];
	srcdocAssignments: string[] = [];
	referrerPolicy = "";
	contentWindow: FakeWindow = fakeWindowObject();
	atAppend: {
		sandbox: string | undefined;
		src: string | undefined;
		referrer: string | undefined;
	} | null = null;

	setAttribute(name: string, value: unknown) {
		this.attributes.set(name.toLowerCase(), String(value));
	}

	getAttribute(name: string): string | null {
		return this.attributes.get(name.toLowerCase()) ?? null;
	}

	set src(value: string) {
		this.srcAssignments.push(String(value));
	}

	get src(): string {
		return this.srcAssignments[this.srcAssignments.length - 1] ?? "";
	}

	set srcdoc(value: string) {
		this.srcdocAssignments.push(String(value));
	}

	get srcdoc(): string {
		return this.srcdocAssignments[this.srcdocAssignments.length - 1] ?? "";
	}

	currentSrc(): string | undefined {
		return this.attributes.get("src") ?? this.srcAssignments.at(-1);
	}

	currentReferrer(): string | undefined {
		return (
			this.attributes.get("referrerpolicy") ??
			(this.referrerPolicy.length > 0 ? this.referrerPolicy : undefined)
		);
	}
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
		location: { href: PROXY_URL, origin: SANDBOX_ORIGIN },
		origin: SANDBOX_ORIGIN,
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
			const frame = new FakeFrame();
			frames.push(frame);
			return frame;
		},
		body: {
			appendChild: (frame: FakeFrame) => {
				frame.atAppend = {
					sandbox: frame.attributes.get("sandbox"),
					src: frame.currentSrc(),
					referrer: frame.currentReferrer(),
				};
				appended.push(frame);
			},
		},
	};
	const setTimeout = (fn: () => void, ms: unknown) => {
		timers.push({ fn, ms });
		return timers.length;
	};

	new Function("window", "document", "setTimeout", "location", PROXY_SCRIPT)(
		window,
		document,
		setTimeout,
		window.location,
	);

	const deliver = (source: unknown, data: unknown, origin = "null") => {
		for (const listener of [...listeners]) {
			listener({ source, data, origin });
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
		parent.posted.filter((p) => methodOf(p.data) === READY);

	const inner = (): FakeWindow => {
		const frame = appended[0];
		if (!frame) {
			throw new Error("no inner frame was appended");
		}
		return frame.contentWindow;
	};

	return {
		parent,
		frames,
		appended,
		timers,
		deliver,
		runTimers,
		announcements,
		inner,
		fromParent: (data: unknown) =>
			deliver(parent, data, "https://dash.example.test"),
		fromInner: (data: unknown) => deliver(inner(), data, "null"),
		frameReady: () =>
			deliver(inner(), { jsonrpc: "2.0", method: FRAME_READY, params: {} }),
		writes: () =>
			inner().posted.filter((p) => methodOf(p.data) === FRAME_WRITE),
		hostFrameMessages: () =>
			parent.posted.filter((p) => {
				const method = methodOf(p.data);
				return method === FRAME_READY || method === FRAME_WRITE;
			}),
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

const CSP_META =
	/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/i;

/**
 * Splits written widget HTML around the first CSP meta tag: what comes
 * before it, its decoded content, and what comes after it.
 */
function splitCspMeta(html: unknown): {
	before: string;
	content: string;
	after: string;
} {
	if (typeof html !== "string") {
		throw new Error("the written html is not a string");
	}
	const match = CSP_META.exec(html);
	if (!match) {
		throw new Error(`no CSP meta tag in ${JSON.stringify(html.slice(0, 200))}`);
	}
	return {
		before: html.slice(0, match.index),
		content: match[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&"),
		after: html.slice(match.index + match[0].length),
	};
}

function withoutCspMeta(html: unknown): string {
	const { before, after } = splitCspMeta(html);
	return before + after;
}

/** A CSP as directive name to source list, refusing a repeated directive. */
function policyDirectives(policy: string): Map<string, string[]> {
	const directives = new Map<string, string[]>();
	for (const part of policy.split(";")) {
		const [name, ...sources] = part.trim().split(/\s+/);
		if (name) {
			expect(directives.has(name.toLowerCase())).toBe(false);
			directives.set(name.toLowerCase(), sources);
		}
	}
	return directives;
}

type Declared = {
	connect?: string[];
	resource?: string[];
	frame?: string[];
	baseUri?: string[];
};

/** The widget policy the README table gives for already-filtered domains. */
function expectedPolicy(declared: Declared): Map<string, string[]> {
	const connect = declared.connect ?? [];
	const resource = declared.resource ?? [];
	const list = (always: string[], domains: string[]) => {
		const all = [...always, ...domains];
		return all.length > 0 ? all : ["'none'"];
	};
	return new Map([
		["default-src", ["'none'"]],
		[
			"script-src",
			list(["'unsafe-inline'", "'unsafe-eval'", "blob:", "data:"], resource),
		],
		["style-src", list(["'unsafe-inline'", "blob:", "data:"], resource)],
		["img-src", list(["blob:", "data:"], resource)],
		["font-src", list(["blob:", "data:"], resource)],
		["media-src", list(["blob:", "data:"], resource)],
		["worker-src", list(["blob:"], resource)],
		["connect-src", list([], connect)],
		[
			"form-action",
			list(
				[],
				connect.filter((entry) => /^https?:/.test(entry)),
			),
		],
		["frame-src", list([], declared.frame ?? [])],
		[
			"base-uri",
			list(
				[],
				[...(declared.baseUri ?? []), ...resource].filter(
					(entry, index, all) => all.indexOf(entry) === index,
				),
			),
		],
		["object-src", ["'none'"]],
	]);
}

function sortedPolicy(
	directives: Map<string, string[]>,
): Array<[string, string[]]> {
	return [...directives.entries()]
		.map((entry): [string, string[]] => [entry[0], [...entry[1]].sort()])
		.sort((a, b) => a[0].localeCompare(b[0]));
}

/** The policy the proxy page writes for a resource-ready with these params. */
function writtenPolicy(params: Record<string, unknown>): Map<string, string[]> {
	return policyDirectives(
		splitCspMeta(writtenWidgetHtml({ html: "<p>w</p>", ...params })).content,
	);
}

/** Boots the page, hands it the widget and completes the frame handshake. */
function writtenWidgetHtml(params: Record<string, unknown>): string {
	const page = bootProxyPage();
	page.fromParent(resourceReady(params));
	page.frameReady();
	const writes = page.writes();
	expect(writes).toHaveLength(1);
	const html = htmlOf(writes[0].data);
	if (typeof html !== "string") {
		throw new Error("the frame write carries no string html");
	}
	return html;
}

describe("proxy page constants", () => {
	test("the method names are the ones the chat host speaks", () => {
		expect(PROXY_READY_METHOD).toBe(READY);
		expect(RESOURCE_READY_METHOD).toBe(RESOURCE_READY);
	});

	test("the frame methods and the frame path are the documented ones", () => {
		expect(FRAME_READY_METHOD).toBe(FRAME_READY);
		expect(FRAME_WRITE_METHOD).toBe(FRAME_WRITE);
		expect(FRAME_PAGE_PATH).toBe("/frame");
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

	test("the frame page HTML carries the frame script inline", () => {
		expect(FRAME_PAGE_HTML).toStartWith("<!DOCTYPE html>");
		expect(FRAME_PAGE_HTML).toContain(`<script>${FRAME_SCRIPT}</script>`);
	});
});

describe("both pages declare light and dark color schemes", () => {
	function headMetaColorScheme(html: string): string | null | undefined {
		const window = new Window();
		const parsed = new window.DOMParser().parseFromString(html, "text/html");
		return parsed.head
			.querySelector('meta[name="color-scheme"]')
			?.getAttribute("content");
	}

	test("the proxy page has a color-scheme meta in its head", () => {
		expect(headMetaColorScheme(PROXY_PAGE_HTML)).toBe("light dark");
	});

	test("the frame page has a color-scheme meta in its head", () => {
		expect(headMetaColorScheme(FRAME_PAGE_HTML)).toBe("light dark");
	});

	test("the proxy style starts with a light dark root color-scheme", () => {
		expect(PROXY_STYLE).toStartWith(":root{color-scheme:light dark}");
		expect(PROXY_PAGE_HTML).toContain(`<style>${PROXY_STYLE}</style>`);
	});
});

describe("proxy page: the ready announcement", () => {
	test("announces itself to its parent the moment it runs", () => {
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

	test("stops announcing once the resource has arrived", () => {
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

describe("proxy page: the inner frame", () => {
	test("creates one inner frame on /frame of this host, with no srcdoc", () => {
		const page = bootProxyPage();
		page.fromParent(
			resourceReady({
				html: "<!doctype html><html><body>hello</body></html>",
				sandbox: "allow-scripts allow-forms",
			}),
		);
		expect(page.frames).toHaveLength(1);
		expect(page.appended).toHaveLength(1);
		const frame = page.appended[0];
		expect(frame.srcdocAssignments).toEqual([]);
		expect(frame.attributes.has("srcdoc")).toBe(false);
		const src = frame.atAppend?.src;
		expect(typeof src).toBe("string");
		const url = new URL(String(src), PROXY_URL);
		expect(url.href).toBe(FRAME_URL);
		expect(url.search).toBe("");
		expect(url.hash).toBe("");
	});

	test("the frame src carries no query even when the widget HTML is large or odd", () => {
		const page = bootProxyPage();
		page.fromParent(
			resourceReady({
				html: "<p>?q=1&uri=ui://x#frag</p>",
				csp: "default-src 'none'",
				sandbox: "allow-scripts",
			}),
		);
		const url = new URL(String(page.appended[0].atAppend?.src), PROXY_URL);
		expect(url.href).toBe(FRAME_URL);
	});

	test("the inner frame sends no referrer", () => {
		const page = bootProxyPage();
		page.fromParent(resourceReady({ html: "<p>w</p>" }));
		expect(page.appended[0].atAppend?.referrer).toBe("no-referrer");
	});

	test("the sandbox attribute is set before the frame is inserted", () => {
		const page = bootProxyPage();
		page.fromParent(
			resourceReady({ html: "<p>w</p>", sandbox: "allow-scripts allow-forms" }),
		);
		expect(tokensOf(page.appended[0].atAppend?.sandbox).sort()).toEqual([
			"allow-forms",
			"allow-scripts",
		]);
	});

	test("the widget HTML is not sent to the frame before it says it is ready", () => {
		const page = bootProxyPage();
		page.fromParent(resourceReady({ html: "<p>w</p>" }));
		expect(page.inner().posted).toHaveLength(0);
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
			const sandbox = page.appended[0].atAppend?.sandbox;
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
			const attribute = page.appended[0].atAppend?.sandbox;
			expect(attribute).toBeDefined();
			for (const token of tokensOf(attribute)) {
				expect(ALLOWED_INNER_TOKENS).toContain(token);
			}
		});
	}

	test("a second resource-ready is ignored: one frame, first HTML written", () => {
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
		expect(tokensOf(page.appended[0].atAppend?.sandbox)).not.toContain(
			"allow-same-origin",
		);
		expect(tokensOf(page.appended[0].attributes.get("sandbox"))).not.toContain(
			"allow-same-origin",
		);
		page.frameReady();
		const writes = page.writes();
		expect(writes).toHaveLength(1);
		expect(withoutCspMeta(htmlOf(writes[0].data))).toBe(
			"<!DOCTYPE html><p>first</p>",
		);
	});

	test("a second resource-ready after the write is ignored too", () => {
		const page = bootProxyPage();
		page.fromParent(resourceReady({ html: "<p>first</p>" }));
		page.frameReady();
		page.fromParent(resourceReady({ html: "<p>second</p>" }));
		expect(page.frames).toHaveLength(1);
		expect(page.writes()).toHaveLength(1);
		expect(withoutCspMeta(htmlOf(page.writes()[0].data))).toBe(
			"<!DOCTYPE html><p>first</p>",
		);
	});

	test("the second resource-ready before the write is not relayed to the widget", () => {
		const page = bootProxyPage();
		page.fromParent(resourceReady({ html: "<p>first</p>" }));
		page.fromParent(resourceReady({ html: "<p>second</p>" }));
		expect(page.inner().posted).toHaveLength(0);
	});

	test("a resource-ready from a window that is not the parent creates nothing", () => {
		const page = bootProxyPage();
		const stranger = fakeWindowObject();
		page.deliver(stranger, resourceReady({ html: "<p>evil</p>" }));
		page.deliver(null, resourceReady({ html: "<p>evil</p>" }));
		expect(page.frames).toHaveLength(0);
		expect(page.appended).toHaveLength(0);
		page.fromParent(resourceReady({ html: "<p>real</p>" }));
		expect(page.appended).toHaveLength(1);
		page.frameReady();
		expect(withoutCspMeta(htmlOf(page.writes()[0].data))).toBe(
			"<!DOCTYPE html><p>real</p>",
		);
	});

	test("a parent message with another method creates nothing", () => {
		const page = bootProxyPage();
		page.fromParent({ jsonrpc: "2.0", method: READY, params: {} });
		page.fromParent({ jsonrpc: "2.0", id: 1, method: "ui/initialize" });
		page.fromParent({ jsonrpc: "2.0", method: FRAME_READY, params: {} });
		page.fromParent({
			jsonrpc: "2.0",
			method: FRAME_WRITE,
			params: { html: "<p>x</p>" },
		});
		page.fromParent(null);
		page.fromParent("sandbox-resource-ready");
		expect(page.frames).toHaveLength(0);
		expect(page.appended).toHaveLength(0);
	});
});

describe("proxy page: the frame write", () => {
	test("answers the frame's ready with the widget HTML behind the CSP meta", () => {
		const html = "<!doctype html><html><head></head><body>hello</body></html>";
		const page = bootProxyPage();
		page.fromParent(resourceReady({ html, sandbox: "allow-scripts" }));
		page.frameReady();
		const posted = page.inner().posted;
		expect(posted).toHaveLength(1);
		expect(methodOf(posted[0].data)).toBe(FRAME_WRITE);
		const split = splitCspMeta(htmlOf(posted[0].data));
		expect(split.before).toBe("<!doctype html>");
		expect(split.before + split.after).toBe(html);
	});

	test("answers the ready only once, however many times it comes", () => {
		const page = bootProxyPage();
		page.fromParent(resourceReady({ html: "<p>w</p>" }));
		page.frameReady();
		page.frameReady();
		page.frameReady();
		expect(page.writes()).toHaveLength(1);
	});

	test("a ready from a window that is not the inner frame gets no write", () => {
		const page = bootProxyPage();
		page.fromParent(resourceReady({ html: "<p>w</p>" }));
		const stranger = fakeWindowObject();
		const ready = { jsonrpc: "2.0", method: FRAME_READY, params: {} };
		page.deliver(stranger, ready);
		page.deliver(null, ready);
		page.deliver(page.parent, ready);
		expect(stranger.posted).toHaveLength(0);
		expect(page.inner().posted).toHaveLength(0);
		expect(
			page.parent.posted.filter((p) => methodOf(p.data) === FRAME_WRITE),
		).toHaveLength(0);
		page.frameReady();
		expect(page.writes()).toHaveLength(1);
	});

	test("a message from the inner frame that is not the ready writes nothing", () => {
		const page = bootProxyPage();
		page.fromParent(resourceReady({ html: "<p>w</p>" }));
		page.fromInner({ jsonrpc: "2.0", id: 1, method: "ui/initialize" });
		page.fromInner(null);
		page.fromInner(FRAME_READY);
		page.fromInner({ method: FRAME_WRITE, params: { html: "<p>x</p>" } });
		expect(page.writes()).toHaveLength(0);
		page.frameReady();
		expect(page.writes()).toHaveLength(1);
		expect(withoutCspMeta(htmlOf(page.writes()[0].data))).toBe(
			"<!DOCTYPE html><p>w</p>",
		);
	});
});

describe("proxy page: the widget CSP meta tag", () => {
	test("MAX_DOMAINS_PER_DIRECTIVE is 64", () => {
		expect(MAX_DOMAINS_PER_DIRECTIVE).toBe(64);
	});

	test("goes right after a leading doctype, the widget left unchanged", () => {
		const html =
			"<!doctype html><html><head><title>t</title></head><body>x</body></html>";
		const split = splitCspMeta(writtenWidgetHtml({ html }));
		expect(split.before).toBe("<!doctype html>");
		expect(split.after).toBe(html.slice("<!doctype html>".length));
	});

	test("keeps the whitespace before a doctype in front of it", () => {
		const html = "  \n\t<!DOCTYPE html>\n<html><body>x</body></html>";
		const split = splitCspMeta(writtenWidgetHtml({ html }));
		expect(split.before).toBe("  \n\t<!DOCTYPE html>");
		expect(split.before + split.after).toBe(html);
	});

	test("an uppercase legacy doctype is a doctype", () => {
		const doctype =
			'<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01//EN" "http://www.w3.org/TR/html4/strict.dtd">';
		const html = `${doctype}<html><body>x</body></html>`;
		const split = splitCspMeta(writtenWidgetHtml({ html }));
		expect(split.before).toBe(doctype);
		expect(split.before + split.after).toBe(html);
	});

	test("goes after an added <!DOCTYPE html> when there is no doctype", () => {
		const html = "<html><head></head><body>x</body></html>";
		const split = splitCspMeta(writtenWidgetHtml({ html }));
		expect(split.before).toBe("<!DOCTYPE html>");
		expect(split.after).toBe(html);
	});

	test("goes after an added <!DOCTYPE html> in a bare fragment", () => {
		const split = splitCspMeta(writtenWidgetHtml({ html: "<p>w</p>" }));
		expect(split.before).toBe("<!DOCTYPE html>");
		expect(split.after).toBe("<p>w</p>");
	});

	test("is written for an empty widget too", () => {
		const split = splitCspMeta(writtenWidgetHtml({ html: "" }));
		expect(split.before).toBe("<!DOCTYPE html>");
		expect(split.after).toBe("");
	});

	test("a script before <head> comes after the meta", () => {
		const html =
			"<!doctype html><script>boot()</script><head><title>t</title></head><body>x</body>";
		const split = splitCspMeta(writtenWidgetHtml({ html }));
		expect(split.before).toBe("<!doctype html>");
		expect(split.after).toStartWith("<script>boot()</script>");
	});

	test("a comment after the doctype comes after the meta", () => {
		const html =
			"<!doctype html><!-- built --><html><head></head><body>x</body></html>";
		const split = splitCspMeta(writtenWidgetHtml({ html }));
		expect(split.before).toBe("<!doctype html>");
		expect(split.after).toStartWith("<!-- built -->");
	});

	test("is never inserted after <head>", () => {
		const html =
			"<html><head><script>first()</script></head><body>x</body></html>";
		const split = splitCspMeta(writtenWidgetHtml({ html }));
		expect(split.before).toBe("<!DOCTYPE html>");
		expect(split.after).toBe(html);
	});

	test("a widget with a <header> but no <head> gets the meta before all its markup", () => {
		const html =
			"<!doctype html><body><header>Title</header><main>x</main></body>";
		const split = splitCspMeta(writtenWidgetHtml({ html }));
		expect(split.before).toBe("<!doctype html>");
		expect(split.after).toBe(html.slice("<!doctype html>".length));
	});

	test("a widget's own CSP meta stays, after this one", () => {
		const own = `<meta http-equiv="Content-Security-Policy" content="img-src *">`;
		const html = `<!doctype html><html><head>${own}</head><body>x</body></html>`;
		const split = splitCspMeta(writtenWidgetHtml({ html }));
		expect(split.before).toBe("<!doctype html>");
		expect(split.after).toBe(html.slice("<!doctype html>".length));
		expect(policyDirectives(split.content).get("img-src")).not.toContain("*");
	});

	test("once parsed, the meta comes before every element of the widget", () => {
		const html = writtenWidgetHtml({
			html: "<!doctype html><html><head><title>t</title></head><body>x</body></html>",
			csp: { connectDomains: ["https://api.example.test"] },
		});
		const parsed = new Window().document;
		parsed.write(html);
		const elements = [...parsed.querySelectorAll("*")].filter(
			(element) =>
				!["html", "head", "body"].includes(element.tagName.toLowerCase()),
		);
		const first = elements[0];
		expect(first?.tagName.toLowerCase()).toBe("meta");
		expect(first?.getAttribute("http-equiv")).toBe("Content-Security-Policy");
		expect(first?.getAttribute("content")).toBe(splitCspMeta(html).content);
	});
});

const DOCTYPE_ONLY = /^[\t\n\f\r ]*<!doctype[^>]*>$/i;

describe("proxy page: the CSP meta is the first element whatever the widget starts with", () => {
	const widget = "<html><head><title>t</title></head><body>x</body></html>";
	const cases: ReadonlyArray<
		readonly [label: string, html: string, before: string, after: string]
	> = [
		[
			"a no-break space (U+00A0) before the doctype",
			`\u00a0<!doctype html>${widget}`,
			"<!DOCTYPE html>",
			`\u00a0<!doctype html>${widget}`,
		],
		[
			"a line separator (U+2028) before the doctype",
			`\u2028<!doctype html>${widget}`,
			"<!DOCTYPE html>",
			`\u2028<!doctype html>${widget}`,
		],
		[
			"an ideographic space (U+3000) before the doctype",
			`\u3000<!doctype html>${widget}`,
			"<!DOCTYPE html>",
			`\u3000<!doctype html>${widget}`,
		],
		[
			"a vertical tab (U+000B) before the doctype",
			`\u000b<!doctype html>${widget}`,
			"<!DOCTYPE html>",
			`\u000b<!doctype html>${widget}`,
		],
		[
			"a thin space (U+2009) before the doctype",
			`\u2009<!DOCTYPE html>${widget}`,
			"<!DOCTYPE html>",
			`\u2009<!DOCTYPE html>${widget}`,
		],
		[
			"a space then a no-break space before the doctype",
			` \u00a0<!doctype html>${widget}`,
			"<!DOCTYPE html>",
			` \u00a0<!doctype html>${widget}`,
		],
		[
			"one byte-order mark before the doctype",
			`\ufeff<!doctype html>${widget}`,
			"<!doctype html>",
			widget,
		],
		[
			"a byte-order mark then ASCII whitespace before the doctype",
			`\ufeff \n<!DOCTYPE html>${widget}`,
			" \n<!DOCTYPE html>",
			widget,
		],
		[
			"two byte-order marks before the doctype",
			`\ufeff\ufeff<!doctype html>${widget}`,
			"<!DOCTYPE html>",
			`\ufeff<!doctype html>${widget}`,
		],
		[
			"a byte-order mark after a space",
			` \ufeff<!doctype html>${widget}`,
			"<!DOCTYPE html>",
			` \ufeff<!doctype html>${widget}`,
		],
		[
			"a byte-order mark and no doctype",
			"\ufeff<p>w</p>",
			"<!DOCTYPE html>",
			"<p>w</p>",
		],
		["only a byte-order mark", "\ufeff", "<!DOCTYPE html>", ""],
		[
			"tab, line feed, form feed, carriage return and space before the doctype",
			`\t\n\f\r <!doctype html>${widget}`,
			"\t\n\f\r <!doctype html>",
			widget,
		],
		[
			"a comment before the doctype",
			`<!-- built --><!doctype html>${widget}`,
			"<!DOCTYPE html>",
			`<!-- built --><!doctype html>${widget}`,
		],
		[
			"whitespace and a comment before the doctype",
			`\n<!-- built -->\n<!DOCTYPE html>${widget}`,
			"<!DOCTYPE html>",
			`\n<!-- built -->\n<!DOCTYPE html>${widget}`,
		],
		["no doctype at all", widget, "<!DOCTYPE html>", widget],
		["a bare text node", "hello", "<!DOCTYPE html>", "hello"],
		["only ASCII whitespace", " \n\t", "<!DOCTYPE html>", " \n\t"],
		["an empty html", "", "<!DOCTYPE html>", ""],
		[
			"an empty html element",
			"<html></html>",
			"<!DOCTYPE html>",
			"<html></html>",
		],
		[
			"a doctype with no closing bracket",
			"<!DOCTYPE html",
			"<!DOCTYPE html>",
			"<!DOCTYPE html",
		],
	];

	for (const [label, html, before, after] of cases) {
		test(`${label}: meta right after ${JSON.stringify(before)}`, () => {
			const written = writtenWidgetHtml({
				html,
				csp: { connectDomains: ["https://api.example.test"] },
			});
			const split = splitCspMeta(written);
			expect(split.before).toBe(before);
			expect(split.after).toBe(after);
			expect(split.before).toMatch(DOCTYPE_ONLY);
			expect(policyDirectives(split.content).get("connect-src")).toEqual([
				"https://api.example.test",
			]);
		});
	}

	test("for every case, only ASCII whitespace and one doctype come before the meta", () => {
		for (const [, html] of cases) {
			const written = writtenWidgetHtml({ html });
			const at = written.search(CSP_META);
			expect(at).toBeGreaterThan(0);
			const prefix = written.slice(0, at);
			expect(prefix).toMatch(DOCTYPE_ONLY);
			expect(prefix.match(/<!doctype/gi)).toHaveLength(1);
			expect(prefix).not.toMatch(/[^\t\n\f\r !-~]/);
		}
	});

	test("the written html never starts with a byte-order mark", () => {
		for (const [, html] of cases) {
			expect(writtenWidgetHtml({ html }).charCodeAt(0)).not.toBe(0xfeff);
		}
	});
});

describe("proxy page: base-uri takes baseUriDomains and resourceDomains", () => {
	test("resourceDomains alone reach base-uri", () => {
		const policy = writtenPolicy({
			csp: { resourceDomains: ["https://cdn.example.test"] },
		});
		expect(policy.get("base-uri")).toEqual(["https://cdn.example.test"]);
	});

	test("baseUriDomains alone reach base-uri", () => {
		const policy = writtenPolicy({
			csp: { baseUriDomains: ["https://base.example.test"] },
		});
		expect(policy.get("base-uri")).toEqual(["https://base.example.test"]);
	});

	test("baseUriDomains come first, then the resourceDomains not already listed", () => {
		const policy = writtenPolicy({
			csp: {
				resourceDomains: ["https://c.example.test", "https://a.example.test"],
				baseUriDomains: ["https://b.example.test", "https://c.example.test"],
			},
		});
		expect(policy.get("base-uri")).toEqual([
			"https://b.example.test",
			"https://c.example.test",
			"https://a.example.test",
		]);
	});

	test("an origin in both lists, written two ways, is listed once", () => {
		const policy = writtenPolicy({
			csp: {
				baseUriDomains: ["HTTPS://Next.Example.TEST/_next/"],
				resourceDomains: [
					" https://next.example.test ",
					"https://next.example.test/x",
				],
			},
		});
		expect(policy.get("base-uri")).toEqual(["https://next.example.test"]);
	});

	test("an entry of either list that is dropped elsewhere is dropped from base-uri too", () => {
		const policy = writtenPolicy({
			csp: {
				baseUriDomains: ["*", "'self'", "data:"],
				resourceDomains: [
					"https:",
					"javascript:alert(1)",
					"https://ok.example.test",
					"'unsafe-inline'",
				],
			},
		});
		expect(policy.get("base-uri")).toEqual(["https://ok.example.test"]);
	});

	test("both lists empty or absent leave base-uri at 'none'", () => {
		for (const csp of [
			{},
			{ baseUriDomains: [], resourceDomains: [] },
			{ baseUriDomains: ["*"], resourceDomains: ["'self'"] },
		]) {
			expect(writtenPolicy({ csp }).get("base-uri")).toEqual(["'none'"]);
		}
	});

	test("an origin declared only in connectDomains or frameDomains stays out of base-uri", () => {
		const policy = writtenPolicy({
			csp: {
				connectDomains: ["https://api.example.test"],
				frameDomains: ["https://embed.example.test"],
			},
		});
		expect(policy.get("base-uri")).toEqual(["'none'"]);
	});

	test("an origin in neither list stays refused next to the declared ones", () => {
		const policy = writtenPolicy({
			csp: {
				connectDomains: ["https://api.example.test"],
				frameDomains: ["https://embed.example.test"],
				resourceDomains: ["https://cdn.example.test"],
				baseUriDomains: ["https://base.example.test"],
			},
		});
		expect(policy.get("base-uri")).toEqual([
			"https://base.example.test",
			"https://cdn.example.test",
		]);
	});

	test("a wildcard resource domain reaches base-uri unchanged", () => {
		const policy = writtenPolicy({
			csp: { resourceDomains: ["https://*.example.test"] },
		});
		expect(policy.get("base-uri")).toEqual(["https://*.example.test"]);
	});

	test("base-uri reads only the first 64 resource domains, like the resource directives", () => {
		const domains = Array.from(
			{ length: 70 },
			(_, i) => `https://r${i}.example.test`,
		);
		const policy = writtenPolicy({ csp: { resourceDomains: domains } });
		expect(policy.get("base-uri")).toEqual(domains.slice(0, 64));
		expect(policy.get("img-src")).toEqual([
			"blob:",
			"data:",
			...domains.slice(0, 64),
		]);
	});

	test("64 base domains and 64 other resource domains all reach base-uri", () => {
		const base = Array.from(
			{ length: 64 },
			(_, i) => `https://b${i}.example.test`,
		);
		const resource = Array.from(
			{ length: 64 },
			(_, i) => `https://r${i}.example.test`,
		);
		const policy = writtenPolicy({
			csp: { baseUriDomains: base, resourceDomains: resource },
		});
		expect(policy.get("base-uri")).toEqual([...base, ...resource]);
	});

	test("the other directives do not change: base domains reach no fetch directive", () => {
		const policy = writtenPolicy({
			csp: {
				baseUriDomains: ["https://base.example.test"],
				resourceDomains: ["https://cdn.example.test"],
			},
		});
		expect(sortedPolicy(policy)).toEqual(
			sortedPolicy(
				new Map([
					["default-src", ["'none'"]],
					[
						"script-src",
						[
							"'unsafe-inline'",
							"'unsafe-eval'",
							"blob:",
							"data:",
							"https://cdn.example.test",
						],
					],
					[
						"style-src",
						["'unsafe-inline'", "blob:", "data:", "https://cdn.example.test"],
					],
					["img-src", ["blob:", "data:", "https://cdn.example.test"]],
					["font-src", ["blob:", "data:", "https://cdn.example.test"]],
					["media-src", ["blob:", "data:", "https://cdn.example.test"]],
					["worker-src", ["blob:", "https://cdn.example.test"]],
					["connect-src", ["'none'"]],
					["form-action", ["'none'"]],
					["frame-src", ["'none'"]],
					[
						"base-uri",
						["https://base.example.test", "https://cdn.example.test"],
					],
					["object-src", ["'none'"]],
				]),
			),
		);
	});

	test("resourceDomains in base-uri never widen form-action, connect-src or frame-src", () => {
		const policy = writtenPolicy({
			csp: { resourceDomains: ["https://cdn.example.test"] },
		});
		expect(policy.get("form-action")).toEqual(["'none'"]);
		expect(policy.get("connect-src")).toEqual(["'none'"]);
		expect(policy.get("frame-src")).toEqual(["'none'"]);
	});
});

describe("proxy page: the widget policy", () => {
	const nothing: ReadonlyArray<readonly [string, unknown]> = [
		["missing", undefined],
		["null", null],
		["a CSP string", "default-src *; connect-src *"],
		["an empty string", ""],
		["a number", 7],
		["true", true],
		["an array", ["https://api.example.test"]],
		["an empty object", {}],
	];
	for (const [label, csp] of nothing) {
		test(`a csp that is ${label} declares nothing: every outside origin is 'none'`, () => {
			const params: Record<string, unknown> = {};
			if (csp !== undefined) {
				params.csp = csp;
			}
			expect(sortedPolicy(writtenPolicy(params))).toEqual(
				sortedPolicy(expectedPolicy({})),
			);
		});
	}

	test("each list lands in its own directives, per the README table", () => {
		const policy = writtenPolicy({
			csp: {
				connectDomains: ["https://api.example.test", "wss://live.example.test"],
				resourceDomains: ["https://cdn.example.test"],
				frameDomains: ["https://embed.example.test"],
				baseUriDomains: ["https://base.example.test"],
			},
		});
		expect(sortedPolicy(policy)).toEqual(
			sortedPolicy(
				expectedPolicy({
					connect: ["https://api.example.test", "wss://live.example.test"],
					resource: ["https://cdn.example.test"],
					frame: ["https://embed.example.test"],
					baseUri: ["https://base.example.test"],
				}),
			),
		);
	});

	test("form-action keeps only the http and https entries of connectDomains", () => {
		const policy = writtenPolicy({
			csp: {
				connectDomains: [
					"wss://live.example.test",
					"http://api.example.test",
					"ws://plain.example.test",
					"https://secure.example.test",
				],
			},
		});
		expect(policy.get("form-action")).toEqual([
			"http://api.example.test",
			"https://secure.example.test",
		]);
	});

	test("only websocket connect domains leave form-action at 'none'", () => {
		const policy = writtenPolicy({
			csp: { connectDomains: ["wss://live.example.test"] },
		});
		expect(policy.get("form-action")).toEqual(["'none'"]);
		expect(policy.get("connect-src")).toEqual(["wss://live.example.test"]);
	});

	test("a list that is not an array declares nothing for that list", () => {
		const policy = writtenPolicy({
			csp: {
				connectDomains: "https://api.example.test",
				resourceDomains: { 0: "https://cdn.example.test", length: 1 },
				frameDomains: null,
			},
		});
		expect(sortedPolicy(policy)).toEqual(sortedPolicy(expectedPolicy({})));
	});

	test("unknown keys in csp add nothing", () => {
		const policy = writtenPolicy({
			csp: {
				scriptDomains: ["https://evil.example.test"],
				"connect-src": ["*"],
				defaultSrc: ["*"],
			},
		});
		expect(sortedPolicy(policy)).toEqual(sortedPolicy(expectedPolicy({})));
	});

	test("no two directives share a name, and connect domains never reach script-src", () => {
		const policy = writtenPolicy({
			csp: { connectDomains: ["https://api.example.test"] },
		});
		expect(policy.get("script-src")).not.toContain("https://api.example.test");
		expect(policy.get("default-src")).toEqual(["'none'"]);
	});

	const kept: ReadonlyArray<readonly [string, string]> = [
		["https://a.example.test", "https://a.example.test"],
		["  https://a.example.test  ", "https://a.example.test"],
		["https://a.example.test\n", "https://a.example.test"],
		["HTTPS://A.Example.TEST", "https://a.example.test"],
		["https://a.example.test/", "https://a.example.test"],
		["https://a.example.test/path/to/x", "https://a.example.test"],
		["https://a.example.test/?x=1&y=2", "https://a.example.test"],
		["https://a.example.test:8443", "https://a.example.test:8443"],
		["https://a.example.test:8443/v1", "https://a.example.test:8443"],
		["https://*.example.test", "https://*.example.test"],
		["http://localhost:3000", "http://localhost:3000"],
		["http://127.0.0.1:3000", "http://127.0.0.1:3000"],
		["https://my-api.example-host.test", "https://my-api.example-host.test"],
		["ws://a.example.test", "ws://a.example.test"],
		["wss://a.example.test:9000", "wss://a.example.test:9000"],
		["WSS://Live.Example.Test", "wss://live.example.test"],
	];
	for (const [entry, source] of kept) {
		test(`keeps ${JSON.stringify(entry)}, written ${source}`, () => {
			const policy = writtenPolicy({
				csp: { connectDomains: [entry], resourceDomains: [entry] },
			});
			expect(policy.get("connect-src")).toEqual([source]);
			expect(policy.get("script-src")).toContain(source);
			expect(policy.get("img-src")).toEqual(["blob:", "data:", source]);
		});
	}

	const dropped: ReadonlyArray<readonly [string, unknown]> = [
		["'self'", "'self'"],
		["'unsafe-inline'", "'unsafe-inline'"],
		["'none'", "'none'"],
		["a bare *", "*"],
		["data:", "data:"],
		["blob:", "blob:"],
		["https:", "https:"],
		["javascript:", "javascript:alert(1)"],
		["ftp", "ftp://a.example.test"],
		["file", "file:///etc/passwd"],
		["no scheme", "a.example.test"],
		["scheme-relative", "//a.example.test"],
		["an empty host", "https://"],
		["a wildcard host", "https://*"],
		["a wildcard in the middle", "https://a.*.example.test"],
		["a wildcard glued to the host", "https://*example.test"],
		["a wildcard after the host", "https://example.test.*"],
		["two wildcards", "https://*.*.example.test"],
		["a wildcard port", "https://a.example.test:*"],
		["user info", "https://user@a.example.test"],
		["an IPv6 host", "https://[::1]:3000"],
		["a semicolon", "https://a.example.test;script-src *"],
		["a semicolon in the path", "https://a.example.test/x;script-src *"],
		["a comma", "https://a.example.test,https://b.example.test"],
		["a space", "https://a.example.test https://b.example.test"],
		["a space in the path", "https://a.example.test/a b"],
		["a newline inside", "https://a.example.test\nhttps://b.example.test"],
		["a single quote", "https://a.example.test'"],
		["a double quote", 'https://a.example.test/"'],
		["a quoted URL", '"https://a.example.test"'],
		[
			"an attribute break-out",
			'https://a.example.test/"><script>alert(1)</script>',
		],
		["an empty string", ""],
		["only spaces", "   "],
		["a number", 443],
		["null", null],
		["an object", { toString: () => "https://a.example.test" }],
		["an array", ["https://a.example.test"]],
		["true", true],
	];
	for (const [label, entry] of dropped) {
		test(`drops an entry that is ${label}`, () => {
			const policy = writtenPolicy({
				csp: {
					connectDomains: [entry],
					resourceDomains: [entry],
					frameDomains: [entry],
					baseUriDomains: [entry],
				},
			});
			expect(sortedPolicy(policy)).toEqual(sortedPolicy(expectedPolicy({})));
		});
	}

	test("drops a host with a non-ASCII letter that matches a-z only by case folding", () => {
		const policy = writtenPolicy({
			csp: {
				connectDomains: ["https://ſ.example.test", "https://ı.example.test"],
			},
		});
		expect(policy.get("connect-src")).toEqual(["'none'"]);
	});

	test("a dropped entry does not take the valid ones down with it", () => {
		const policy = writtenPolicy({
			csp: {
				connectDomains: [
					"*",
					"https://a.example.test",
					"'self'",
					"https://b.example.test",
				],
			},
		});
		expect(policy.get("connect-src")).toEqual([
			"https://a.example.test",
			"https://b.example.test",
		]);
	});

	test("duplicates are kept once, in first-seen order", () => {
		const policy = writtenPolicy({
			csp: {
				connectDomains: [
					"https://b.example.test",
					"https://a.example.test",
					"HTTPS://B.EXAMPLE.TEST/x",
					" https://a.example.test ",
					"https://c.example.test",
					"https://b.example.test",
				],
			},
		});
		expect(policy.get("connect-src")).toEqual([
			"https://b.example.test",
			"https://a.example.test",
			"https://c.example.test",
		]);
	});

	test("an origin with and without a port are two sources", () => {
		const policy = writtenPolicy({
			csp: {
				connectDomains: [
					"https://a.example.test",
					"https://a.example.test:8443",
				],
			},
		});
		expect(policy.get("connect-src")).toEqual([
			"https://a.example.test",
			"https://a.example.test:8443",
		]);
	});

	test("at most 64 entries of a list are read: the first 64 of 70", () => {
		const domains = Array.from(
			{ length: 70 },
			(_, i) => `https://d${i}.example.test`,
		);
		const policy = writtenPolicy({ csp: { connectDomains: domains } });
		expect(policy.get("connect-src")).toEqual(domains.slice(0, 64));
	});

	test("an entry after the first 64 is not read, even when those 64 were dropped", () => {
		const junk = Array.from({ length: 64 }, () => "*");
		const policy = writtenPolicy({
			csp: { connectDomains: [...junk, "https://late.example.test"] },
		});
		expect(policy.get("connect-src")).toEqual(["'none'"]);
	});

	test("the 64 limit applies to each list on its own", () => {
		const domains = Array.from(
			{ length: 64 },
			(_, i) => `https://r${i}.example.test`,
		);
		const policy = writtenPolicy({
			csp: {
				resourceDomains: domains,
				connectDomains: ["https://api.example.test"],
				frameDomains: ["https://embed.example.test"],
			},
		});
		expect(policy.get("img-src")).toEqual(["blob:", "data:", ...domains]);
		expect(policy.get("connect-src")).toEqual(["https://api.example.test"]);
		expect(policy.get("frame-src")).toEqual(["https://embed.example.test"]);
	});

	test("a hostile entry cannot break out of the content attribute or add a directive", () => {
		const hostile = [
			'https://a.example.test/"><script>alert(1)</script>',
			"https://a.example.test; script-src *",
			"https://a.example.test/&quot;><script>alert(2)</script>",
			"'unsafe-hashes' https://b.example.test",
			'https://c.example.test/"; connect-src *',
		];
		const html = writtenWidgetHtml({
			html: "<!doctype html><html><head></head><body>x</body></html>",
			csp: {
				connectDomains: hostile,
				resourceDomains: hostile,
				frameDomains: hostile,
				baseUriDomains: hostile,
			},
		});
		const parsed = new Window().document;
		parsed.write(html);
		expect(parsed.querySelectorAll("script")).toHaveLength(0);
		const metas = parsed.querySelectorAll(
			'meta[http-equiv="Content-Security-Policy"]',
		);
		expect(metas).toHaveLength(1);
		const content = metas[0].getAttribute("content") ?? "";
		const directives = policyDirectives(content);
		expect([...directives.keys()].sort()).toEqual(
			[...expectedPolicy({}).keys()].sort(),
		);
		for (const sources of directives.values()) {
			expect(sources).not.toContain("*");
		}
		expect(directives.get("connect-src")).not.toContain("'unsafe-hashes'");
	});

	test("the content attribute never holds a raw double quote or ampersand", () => {
		const html = writtenWidgetHtml({
			html: "<p>w</p>",
			csp: {
				connectDomains: [
					"https://a.example.test/?a=1&b=2",
					'https://b.example.test/"',
				],
			},
		});
		const start = html.indexOf('content="') + 'content="'.length;
		const end = html.indexOf('">', start);
		const raw = html.slice(start, end);
		expect(raw).not.toContain('"');
		expect(raw.replace(/&(amp|quot);/g, "")).not.toContain("&");
	});

	test("the first resource-ready's csp is kept, a second one ignored", () => {
		const page = bootProxyPage();
		page.fromParent(
			resourceReady({
				html: "<p>w</p>",
				csp: { connectDomains: ["https://first.example.test"] },
			}),
		);
		page.fromParent(
			resourceReady({
				html: "<p>w</p>",
				csp: {
					connectDomains: ["*"],
					resourceDomains: ["https://second.example.test"],
				},
			}),
		);
		page.frameReady();
		const policy = policyDirectives(
			splitCspMeta(htmlOf(page.writes()[0].data)).content,
		);
		expect(policy.get("connect-src")).toEqual(["https://first.example.test"]);
		expect(policy.get("script-src")).not.toContain(
			"https://second.example.test",
		);
	});
});

describe("proxy page: the relay", () => {
	function writtenPage() {
		const page = bootProxyPage();
		page.fromParent(resourceReady({ html: "<p>w</p>" }));
		page.frameReady();
		const inner = page.inner();
		page.parent.posted.length = 0;
		inner.posted.length = 0;
		return { page, inner };
	}

	test("after the write, a message from the parent reaches the widget unchanged", () => {
		const { page, inner } = writtenPage();
		const message = {
			jsonrpc: "2.0",
			method: "ui/notifications/tool-result",
			params: { content: [{ type: "text", text: "ok" }] },
		};
		page.fromParent(message);
		expect(inner.posted).toHaveLength(1);
		expect(inner.posted[0].data).toEqual(message);
	});

	test("after the write, a message from the widget reaches the parent unchanged", () => {
		const { page, inner } = writtenPage();
		const message = { jsonrpc: "2.0", id: 3, method: "tools/call" };
		page.deliver(inner, message);
		expect(page.parent.posted).toHaveLength(1);
		expect(page.parent.posted[0].data).toEqual(message);
	});

	test("a message from any other window is relayed nowhere", () => {
		const { page, inner } = writtenPage();
		page.deliver(fakeWindowObject(), {
			jsonrpc: "2.0",
			id: 9,
			method: "ui/message",
		});
		page.deliver(null, { jsonrpc: "2.0", id: 10, method: "ui/message" });
		expect(page.parent.posted).toHaveLength(0);
		expect(inner.posted).toHaveLength(0);
	});

	test("a parent message before the resource is relayed nowhere and breaks nothing", () => {
		const page = bootProxyPage();
		page.fromParent({
			jsonrpc: "2.0",
			id: 1,
			method: "ui/notifications/tool-input",
		});
		page.fromParent(resourceReady({ html: "<p>w</p>" }));
		page.frameReady();
		expect(page.inner().posted).toHaveLength(1);
		expect(methodOf(page.inner().posted[0].data)).toBe(FRAME_WRITE);
	});

	test("a parent message between the resource and the frame's ready does not reach the frame before the write", () => {
		const page = bootProxyPage();
		page.fromParent(resourceReady({ html: "<p>w</p>" }));
		page.fromParent({
			jsonrpc: "2.0",
			method: "ui/notifications/tool-input",
			params: {},
		});
		expect(page.inner().posted).toHaveLength(0);
		page.frameReady();
		expect(page.inner().posted.length).toBeGreaterThanOrEqual(1);
		expect(methodOf(page.inner().posted[0].data)).toBe(FRAME_WRITE);
	});

	test("a message from the inner frame before the write never reaches the parent", () => {
		const page = bootProxyPage();
		page.fromParent(resourceReady({ html: "<p>w</p>" }));
		page.parent.posted.length = 0;
		page.fromInner({ jsonrpc: "2.0", id: 1, method: "ui/initialize" });
		page.fromInner({ jsonrpc: "2.0", method: "ui/notifications/size-changed" });
		expect(page.parent.posted).toHaveLength(0);
	});

	test("the frame's ready never reaches the parent", () => {
		const page = bootProxyPage();
		page.fromParent(resourceReady({ html: "<p>w</p>" }));
		page.frameReady();
		expect(page.hostFrameMessages()).toHaveLength(0);
	});

	test("a repeated frame ready after the write never reaches the parent", () => {
		const { page } = writtenPage();
		page.frameReady();
		expect(page.hostFrameMessages()).toHaveLength(0);
		expect(page.writes()).toHaveLength(0);
	});

	test("a frame write sent by the widget after the write never reaches the parent", () => {
		const { page } = writtenPage();
		page.fromInner({
			jsonrpc: "2.0",
			method: FRAME_WRITE,
			params: { html: "<p>x</p>" },
		});
		expect(page.hostFrameMessages()).toHaveLength(0);
	});

	test("the widget's ordinary messages still reach the parent after a stray frame message", () => {
		const { page } = writtenPage();
		page.frameReady();
		const message = { jsonrpc: "2.0", id: 4, method: "ui/open-link" };
		page.fromInner(message);
		expect(page.parent.posted.map((p) => p.data)).toContainEqual(message);
	});
});

/**
 * Runs the frame page script against a hand-made `window` (also `self`),
 * `location` and `document`, recording `document.open/write/close`.
 */
type StorageLike = {
	readonly length: number;
	key: (index: number) => string | null;
	getItem: (name: string) => string | null;
	setItem: (name: unknown, value: unknown) => void;
	removeItem: (name: unknown) => void;
	clear: () => void;
};

function isStorageLike(value: unknown): value is StorageLike {
	if (typeof value !== "object" || value === null) {
		return false;
	}
	return ["key", "getItem", "setItem", "removeItem", "clear"].every(
		(name) => typeof Reflect.get(value, name) === "function",
	);
}

function opaqueOriginError(name: string): Error {
	return new Error(
		`SecurityError: ${name} is not available in an opaque origin`,
	);
}

function throwingAccessors(names: string[]): object {
	const proto = {};
	for (const name of names) {
		Object.defineProperty(proto, name, {
			configurable: true,
			get() {
				throw opaqueOriginError(name);
			},
			set() {
				throw opaqueOriginError(name);
			},
		});
	}
	return proto;
}

function attempt(
	fn: () => unknown,
): { ok: true; value: unknown } | { ok: false } {
	try {
		return { ok: true, value: fn() };
	} catch {
		return { ok: false };
	}
}

type FrameWindow = {
	parent: unknown;
	origin: unknown;
	location: { href: string; origin: string };
	addEventListener: (type: string, fn: MessageListener) => void;
};

type FrameDocument = {
	open: (...args: unknown[]) => void;
	write: (...args: unknown[]) => void;
	writeln: (...args: unknown[]) => void;
	close: (...args: unknown[]) => void;
};

/**
 * Runs the frame page script against a hand-made `window` (also `self`),
 * `location` and `document`, recording `document.open/write/close`. Like a
 * document with an opaque origin, `document.cookie`, `localStorage` and
 * `sessionStorage` throw until something replaces them.
 */
function bootFramePage(input: {
	origin: unknown;
	href?: string;
	framed?: boolean;
	parent?: FakeWindow;
}) {
	const href = input.href ?? FRAME_URL;
	const parent = input.parent ?? fakeWindowObject();
	const listeners: MessageListener[] = [];
	const calls: Array<{ op: string; args: unknown[] }> = [];
	const seenAtOpen: Array<{
		cookie: ReturnType<typeof attempt>;
		localStorage: ReturnType<typeof attempt>;
		sessionStorage: ReturnType<typeof attempt>;
	}> = [];

	const window: FrameWindow = Object.assign(
		Object.create(throwingAccessors(["localStorage", "sessionStorage"])),
		{
			parent,
			origin: input.origin,
			location: { href, origin: new URL(href).origin },
			addEventListener: (type: string, fn: MessageListener) => {
				if (type === "message") {
					listeners.push(fn);
				}
			},
		},
	);
	if (input.framed === false) {
		window.parent = window;
	}
	const document: FrameDocument = Object.assign(
		Object.create(throwingAccessors(["cookie"])),
		{
			open: (...args: unknown[]) => {
				seenAtOpen.push({
					cookie: attempt(() => Reflect.get(document, "cookie")),
					localStorage: attempt(() => Reflect.get(window, "localStorage")),
					sessionStorage: attempt(() => Reflect.get(window, "sessionStorage")),
				});
				calls.push({ op: "open", args });
			},
			write: (...args: unknown[]) => {
				calls.push({ op: "write", args });
			},
			writeln: (...args: unknown[]) => {
				calls.push({ op: "writeln", args });
			},
			close: (...args: unknown[]) => {
				calls.push({ op: "close", args });
			},
		},
	);

	new Function(
		"window",
		"self",
		"location",
		"document",
		"origin",
		"parent",
		FRAME_SCRIPT,
	)(window, window, window.location, document, window.origin, window.parent);

	const deliver = (source: unknown, data: unknown, origin: string) => {
		for (const listener of [...listeners]) {
			listener({ source, data, origin });
		}
	};

	const storage = (name: "localStorage" | "sessionStorage"): StorageLike => {
		const value = Reflect.get(window, name);
		if (!isStorageLike(value)) {
			throw new Error(`${name} is not a storage object`);
		}
		return value;
	};

	return {
		window,
		document,
		parent,
		calls,
		seenAtOpen,
		deliver,
		readies: () =>
			parent.posted.filter((p) => methodOf(p.data) === FRAME_READY),
		writtenHtml: () =>
			calls
				.filter((c) => c.op === "write" || c.op === "writeln")
				.map((c) => c.args.join("")),
		fromParent: (data: unknown, origin = SANDBOX_ORIGIN) =>
			deliver(window.parent, data, origin),
		readCookie: (): unknown => Reflect.get(document, "cookie"),
		setCookie: (value: unknown) => {
			Reflect.set(document, "cookie", value);
		},
		storage,
		nothingInstalled: () =>
			Object.getOwnPropertyDescriptor(document, "cookie") === undefined &&
			Object.getOwnPropertyDescriptor(window, "localStorage") === undefined &&
			Object.getOwnPropertyDescriptor(window, "sessionStorage") === undefined &&
			!attempt(() => Reflect.get(document, "cookie")).ok &&
			!attempt(() => Reflect.get(window, "localStorage")).ok &&
			!attempt(() => Reflect.get(window, "sessionStorage")).ok,
	};
}

function frameWrite(html: unknown) {
	return { jsonrpc: "2.0", method: FRAME_WRITE, params: { html } };
}

describe("frame page: the ready message", () => {
	test("posts the ready to its parent, addressed to this host's origin", () => {
		const frame = bootFramePage({ origin: "null" });
		const readies = frame.readies();
		expect(readies).toHaveLength(1);
		expect(readies[0].targetOrigin).toBe(SANDBOX_ORIGIN);
		expect(frame.parent.posted).toHaveLength(1);
	});

	test("addresses the ready to the host's origin with its port", () => {
		const frame = bootFramePage({
			origin: "null",
			href: "http://127.0.0.1:3999/frame",
		});
		expect(frame.readies()).toHaveLength(1);
		expect(frame.readies()[0].targetOrigin).toBe("http://127.0.0.1:3999");
	});

	test("never addresses the ready to every origin", () => {
		const frame = bootFramePage({ origin: "null" });
		for (const post of frame.parent.posted) {
			expect(post.targetOrigin).not.toBe("*");
		}
	});

	for (const origin of [
		SANDBOX_ORIGIN,
		"https://app.waniwani.ai",
		"",
		undefined,
		null,
	]) {
		test(`does nothing when its own origin is ${JSON.stringify(origin)} instead of "null"`, () => {
			const frame = bootFramePage({ origin });
			expect(frame.parent.posted).toHaveLength(0);
			frame.fromParent(frameWrite("<p>w</p>"));
			expect(frame.calls).toHaveLength(0);
		});
	}

	test("does nothing when it is not framed", () => {
		const frame = bootFramePage({ origin: "null", framed: false });
		expect(frame.parent.posted).toHaveLength(0);
		frame.fromParent(frameWrite("<p>w</p>"));
		expect(frame.calls).toHaveLength(0);
	});
});

describe("frame page: the write", () => {
	test("a write from its parent on this host replaces the document", () => {
		const frame = bootFramePage({ origin: "null" });
		const html = "<!doctype html><html><head></head><body>widget</body></html>";
		frame.fromParent(frameWrite(html));
		expect(frame.calls.map((c) => c.op)).toEqual(["open", "write", "close"]);
		expect(frame.writtenHtml()).toEqual([html]);
	});

	test("an empty string html is still a string and is written", () => {
		const frame = bootFramePage({ origin: "null" });
		frame.fromParent(frameWrite(""));
		expect(frame.calls.map((c) => c.op)).toEqual(["open", "write", "close"]);
		expect(frame.writtenHtml()).toEqual([""]);
	});

	test("accepts one write only", () => {
		const frame = bootFramePage({ origin: "null" });
		frame.fromParent(frameWrite("<p>first</p>"));
		frame.fromParent(frameWrite("<p>second</p>"));
		expect(frame.writtenHtml()).toEqual(["<p>first</p>"]);
		expect(frame.calls.filter((c) => c.op === "open")).toHaveLength(1);
	});

	test("a write from a window that is not its parent is ignored", () => {
		const frame = bootFramePage({ origin: "null" });
		frame.deliver(
			fakeWindowObject(),
			frameWrite("<p>evil</p>"),
			SANDBOX_ORIGIN,
		);
		frame.deliver(null, frameWrite("<p>evil</p>"), SANDBOX_ORIGIN);
		frame.deliver(frame.window, frameWrite("<p>evil</p>"), SANDBOX_ORIGIN);
		expect(frame.calls).toHaveLength(0);
		frame.fromParent(frameWrite("<p>real</p>"));
		expect(frame.writtenHtml()).toEqual(["<p>real</p>"]);
	});

	for (const origin of [
		"null",
		"",
		"https://app.waniwani.ai",
		"https://dash.example.test",
		"http://sandbox.example.test",
		"https://sandbox.example.test:8443",
		"https://sandbox.example.test.evil.test",
		"https://evil.sandbox.example.test",
		`${SANDBOX_ORIGIN}/`,
		"*",
	]) {
		test(`a write from its parent at origin ${JSON.stringify(origin)} is ignored`, () => {
			const frame = bootFramePage({ origin: "null" });
			frame.fromParent(frameWrite("<p>evil</p>"), origin);
			expect(frame.calls).toHaveLength(0);
			frame.fromParent(frameWrite("<p>real</p>"));
			expect(frame.writtenHtml()).toEqual(["<p>real</p>"]);
		});
	}

	test("on a host with a port, only that exact origin may write", () => {
		const frame = bootFramePage({
			origin: "null",
			href: "http://127.0.0.1:3999/frame",
		});
		frame.fromParent(frameWrite("<p>evil</p>"), "http://127.0.0.1");
		frame.fromParent(frameWrite("<p>evil</p>"), "http://127.0.0.1:4000");
		frame.fromParent(frameWrite("<p>evil</p>"), "http://localhost:3999");
		expect(frame.calls).toHaveLength(0);
		frame.fromParent(frameWrite("<p>real</p>"), "http://127.0.0.1:3999");
		expect(frame.writtenHtml()).toEqual(["<p>real</p>"]);
	});

	const notStrings: ReadonlyArray<readonly [string, unknown]> = [
		["undefined", undefined],
		["null", null],
		["a number", 42],
		["an object", { toString: () => "<p>x</p>" }],
		["an array", ["<p>x</p>"]],
		["a boolean", true],
	];
	for (const [label, html] of notStrings) {
		test(`a write whose html is ${label} is ignored`, () => {
			const frame = bootFramePage({ origin: "null" });
			frame.fromParent(frameWrite(html));
			expect(frame.calls).toHaveLength(0);
			frame.fromParent(frameWrite("<p>real</p>"));
			expect(frame.writtenHtml()).toEqual(["<p>real</p>"]);
		});
	}

	test("messages that are not a frame write are ignored", () => {
		const frame = bootFramePage({ origin: "null" });
		frame.fromParent(null);
		frame.fromParent("<p>x</p>");
		frame.fromParent({ method: FRAME_WRITE });
		frame.fromParent({ method: FRAME_WRITE, params: null });
		frame.fromParent({ method: FRAME_WRITE, html: "<p>x</p>" });
		frame.fromParent({ method: FRAME_READY, params: { html: "<p>x</p>" } });
		frame.fromParent({ method: RESOURCE_READY, params: { html: "<p>x</p>" } });
		frame.fromParent({ method: "ui/initialize", params: { html: "<p>x</p>" } });
		expect(frame.calls).toHaveLength(0);
		frame.fromParent(frameWrite("<p>real</p>"));
		expect(frame.writtenHtml()).toEqual(["<p>real</p>"]);
	});
});

describe("proxy page and frame page together", () => {
	function wire(params: Record<string, unknown>) {
		const page = bootProxyPage();
		page.fromParent(resourceReady(params));
		const inner = page.inner();
		const proxyAsSeenByFrame = fakeWindowObject();
		proxyAsSeenByFrame.forward = (data) => {
			page.deliver(inner, data, "null");
		};
		const toFrame: unknown[] = [];
		inner.forward = (data) => {
			toFrame.push(data);
		};
		const frame = bootFramePage({
			origin: "null",
			parent: proxyAsSeenByFrame,
		});
		const flush = () => {
			while (toFrame.length > 0) {
				frame.deliver(proxyAsSeenByFrame, toFrame.shift(), SANDBOX_ORIGIN);
			}
		};
		flush();
		inner.forward = (data) => {
			frame.deliver(proxyAsSeenByFrame, data, SANDBOX_ORIGIN);
		};
		expect(frame.readies()).toHaveLength(1);
		return { page, inner, frame, widget: proxyAsSeenByFrame };
	}

	test("the handshake writes the widget HTML with its csp into the frame", () => {
		const widget = "<html><head></head><body>w</body></html>";
		const { frame } = wire({
			html: widget,
			csp: { connectDomains: ["https://api.example.test"] },
		});
		expect(frame.calls.map((c) => c.op)).toEqual(["open", "write", "close"]);
		const [html] = frame.writtenHtml();
		const split = splitCspMeta(html);
		expect(split.before).toBe("<!DOCTYPE html>");
		expect(split.after).toBe(widget);
		expect(sortedPolicy(policyDirectives(split.content))).toEqual(
			sortedPolicy(expectedPolicy({ connect: ["https://api.example.test"] })),
		);
	});

	test("the host sees none of the frame messages, then the widget's own", () => {
		const { page, widget } = wire({ html: "<p>w</p>" });
		expect(page.hostFrameMessages()).toHaveLength(0);
		const message = { jsonrpc: "2.0", id: 1, method: "ui/initialize" };
		widget.postMessage(message, "*");
		expect(page.parent.posted.at(-1)?.data).toEqual(message);
		expect(page.hostFrameMessages()).toHaveLength(0);
	});

	test("after the handshake a host message reaches the widget", () => {
		const { page, inner } = wire({ html: "<p>w</p>" });
		const message = { jsonrpc: "2.0", method: "ui/notifications/tool-input" };
		page.fromParent(message);
		expect(inner.posted.at(-1)?.data).toEqual(message);
	});
});

/** A frame page that accepted one valid write. */
function writtenFramePage() {
	const frame = bootFramePage({ origin: "null" });
	frame.fromParent(frameWrite("<p>widget</p>"));
	expect(frame.writtenHtml()).toEqual(["<p>widget</p>"]);
	return frame;
}

describe("frame page: in-memory state for an opaque origin", () => {
	test("cookie and both storages throw before any write, like an opaque origin", () => {
		const frame = bootFramePage({ origin: "null" });
		expect(frame.nothingInstalled()).toBe(true);
	});

	test("cookie, localStorage and sessionStorage work by the time document.open runs", () => {
		const frame = writtenFramePage();
		expect(frame.seenAtOpen).toHaveLength(1);
		const [seen] = frame.seenAtOpen;
		expect(seen.cookie).toEqual({ ok: true, value: "" });
		expect(seen.localStorage.ok).toBe(true);
		expect(seen.sessionStorage.ok).toBe(true);
		if (seen.localStorage.ok && seen.sessionStorage.ok) {
			expect(isStorageLike(seen.localStorage.value)).toBe(true);
			expect(isStorageLike(seen.sessionStorage.value)).toBe(true);
		}
	});

	test("the storage objects stay the same objects after the write", () => {
		const frame = writtenFramePage();
		const [seen] = frame.seenAtOpen;
		expect(seen.localStorage.ok && seen.localStorage.value).toBe(
			frame.storage("localStorage"),
		);
		expect(seen.sessionStorage.ok && seen.sessionStorage.value).toBe(
			frame.storage("sessionStorage"),
		);
	});

	const rejected: ReadonlyArray<
		readonly [string, (frame: ReturnType<typeof bootFramePage>) => void]
	> = [
		[
			"a write from another window",
			(frame) =>
				frame.deliver(
					fakeWindowObject(),
					frameWrite("<p>x</p>"),
					SANDBOX_ORIGIN,
				),
		],
		[
			"a write from another origin",
			(frame) =>
				frame.fromParent(frameWrite("<p>x</p>"), "https://app.waniwani.ai"),
		],
		[
			"a write with a non-string html",
			(frame) => frame.fromParent(frameWrite(7)),
		],
		[
			"a message that is not a write",
			(frame) =>
				frame.fromParent({ method: FRAME_READY, params: { html: "<p>x</p>" } }),
		],
	];
	for (const [label, send] of rejected) {
		test(`${label} installs nothing`, () => {
			const frame = bootFramePage({ origin: "null" });
			send(frame);
			expect(frame.calls).toHaveLength(0);
			expect(frame.nothingInstalled()).toBe(true);
		});
	}

	for (const origin of [SANDBOX_ORIGIN, undefined]) {
		test(`a page whose origin is ${JSON.stringify(origin)} installs nothing on a valid write`, () => {
			const frame = bootFramePage({ origin });
			frame.fromParent(frameWrite("<p>x</p>"));
			expect(frame.nothingInstalled()).toBe(true);
		});
	}

	test("a page that is not framed installs nothing on a valid write", () => {
		const frame = bootFramePage({ origin: "null", framed: false });
		frame.fromParent(frameWrite("<p>x</p>"));
		expect(frame.nothingInstalled()).toBe(true);
	});

	test("a second write does not reset the cookies or the storage", () => {
		const frame = writtenFramePage();
		frame.setCookie("a=1");
		frame.storage("localStorage").setItem("k", "v");
		frame.storage("sessionStorage").setItem("s", "t");
		frame.fromParent(frameWrite("<p>again</p>"));
		expect(frame.readCookie()).toBe("a=1");
		expect(frame.storage("localStorage").getItem("k")).toBe("v");
		expect(frame.storage("sessionStorage").getItem("s")).toBe("t");
	});

	test("cookies and storage are never posted anywhere", () => {
		const frame = writtenFramePage();
		const before = frame.parent.posted.length;
		frame.setCookie("session=secret-value");
		frame.storage("localStorage").setItem("token", "secret-value");
		frame.storage("sessionStorage").setItem("token", "secret-value");
		frame.readCookie();
		frame.storage("localStorage").getItem("token");
		expect(frame.parent.posted).toHaveLength(before);
		expect(JSON.stringify(frame.parent.posted)).not.toContain("secret-value");
	});
});

describe("frame page: the in-memory document.cookie", () => {
	const past = "Thu, 01 Jan 1970 00:00:00 GMT";
	const future = "Fri, 31 Dec 9999 23:59:59 GMT";

	test("starts empty", () => {
		expect(writtenFramePage().readCookie()).toBe("");
	});

	test("reads back the cookies set, in order, without their attributes", () => {
		const frame = writtenFramePage();
		frame.setCookie("a=1");
		frame.setCookie("b=2; path=/; SameSite=Lax");
		expect(frame.readCookie()).toBe("a=1; b=2");
	});

	test("setting a cookie again replaces its value", () => {
		const frame = writtenFramePage();
		frame.setCookie("a=1");
		frame.setCookie("b=2");
		frame.setCookie("a=3");
		expect(frame.readCookie()).toBe("a=3; b=2");
	});

	test("attributes after the first ; are not part of the value", () => {
		const frame = writtenFramePage();
		frame.setCookie(
			`a=1; Secure; HttpOnly; Domain=example.test; expires=${future}`,
		);
		expect(frame.readCookie()).toBe("a=1");
	});

	test("a value may contain =", () => {
		const frame = writtenFramePage();
		frame.setCookie("token=a=b==");
		expect(frame.readCookie()).toBe("token=a=b==");
	});

	test("an empty value is kept", () => {
		const frame = writtenFramePage();
		frame.setCookie("a=");
		expect(frame.readCookie()).toBe("a=");
	});

	test("whitespace around the name and the value is trimmed", () => {
		const frame = writtenFramePage();
		frame.setCookie("  a = 1 ; path=/");
		expect(frame.readCookie()).toBe("a=1");
	});

	for (const attribute of [
		"max-age=0",
		"Max-Age=0",
		"max-age=-1",
		"MAX-AGE=-3600",
		`expires=${past}`,
		`Expires=${past}`,
	]) {
		test(`"${attribute}" removes the cookie and only that cookie`, () => {
			const frame = writtenFramePage();
			frame.setCookie("a=1");
			frame.setCookie("b=2");
			frame.setCookie(`a=gone; path=/; ${attribute}`);
			expect(frame.readCookie()).toBe("b=2");
		});
	}

	test("removing a cookie that does not exist changes nothing", () => {
		const frame = writtenFramePage();
		frame.setCookie("b=2");
		frame.setCookie("a=1; max-age=0");
		expect(frame.readCookie()).toBe("b=2");
	});

	for (const attribute of [
		"max-age=3600",
		`expires=${future}`,
		"expires=not a date",
		"max-age=soon",
	]) {
		test(`"${attribute}" keeps the cookie`, () => {
			const frame = writtenFramePage();
			frame.setCookie(`a=1; ${attribute}`);
			expect(frame.readCookie()).toBe("a=1");
		});
	}

	test("max-age wins over a past expires, like in a browser", () => {
		const frame = writtenFramePage();
		frame.setCookie(`a=1; expires=${past}; max-age=3600`);
		expect(frame.readCookie()).toBe("a=1");
	});

	for (const value of ["noequals", "", "=value", "  =value", "; a=1"]) {
		test(`setting ${JSON.stringify(value)} changes nothing`, () => {
			const frame = writtenFramePage();
			frame.setCookie("keep=1");
			frame.setCookie(value);
			expect(frame.readCookie()).toBe("keep=1");
		});
	}

	test("a cookie named like an Object property reads back its own value", () => {
		const frame = writtenFramePage();
		frame.setCookie("__proto__=1");
		frame.setCookie("constructor=2");
		frame.setCookie("toString=3");
		expect(frame.readCookie()).toBe("__proto__=1; constructor=2; toString=3");
	});

	test("document.cookie is not localStorage: they never share entries", () => {
		const frame = writtenFramePage();
		frame.setCookie("a=1");
		expect(frame.storage("localStorage").getItem("a")).toBeNull();
		expect(frame.storage("localStorage").length).toBe(0);
		frame.storage("localStorage").setItem("b", "2");
		expect(frame.readCookie()).toBe("a=1");
	});
});

describe("frame page: in-memory localStorage and sessionStorage", () => {
	for (const name of ["localStorage", "sessionStorage"] satisfies Array<
		"localStorage" | "sessionStorage"
	>) {
		describe(name, () => {
			test("starts empty", () => {
				const store = writtenFramePage().storage(name);
				expect(store.length).toBe(0);
				expect(store.key(0)).toBeNull();
			});

			test("getItem is null for an absent key, even one named like an Object property", () => {
				const store = writtenFramePage().storage(name);
				for (const key of [
					"missing",
					"toString",
					"constructor",
					"__proto__",
					"hasOwnProperty",
				]) {
					expect(store.getItem(key)).toBeNull();
				}
			});

			test("setItem stores strings and getItem reads them back", () => {
				const store = writtenFramePage().storage(name);
				store.setItem("a", "1");
				expect(store.getItem("a")).toBe("1");
				expect(store.length).toBe(1);
			});

			test("setItem turns values and names into strings", () => {
				const store = writtenFramePage().storage(name);
				store.setItem("n", 5);
				store.setItem("o", { x: 1 });
				store.setItem("u", undefined);
				store.setItem("z", null);
				store.setItem("b", false);
				store.setItem(7, "seven");
				expect(store.getItem("n")).toBe("5");
				expect(store.getItem("o")).toBe("[object Object]");
				expect(store.getItem("u")).toBe("undefined");
				expect(store.getItem("z")).toBe("null");
				expect(store.getItem("b")).toBe("false");
				expect(store.getItem("7")).toBe("seven");
			});

			test("setItem on an existing key replaces the value and keeps the length", () => {
				const store = writtenFramePage().storage(name);
				store.setItem("a", "1");
				store.setItem("a", "2");
				expect(store.getItem("a")).toBe("2");
				expect(store.length).toBe(1);
			});

			test("keys named like Object properties hold their own values", () => {
				const store = writtenFramePage().storage(name);
				store.setItem("__proto__", "p");
				store.setItem("constructor", "c");
				store.setItem("toString", "t");
				expect(store.getItem("__proto__")).toBe("p");
				expect(store.getItem("constructor")).toBe("c");
				expect(store.getItem("toString")).toBe("t");
				expect(store.length).toBe(3);
			});

			test("an empty key is a key like any other", () => {
				const store = writtenFramePage().storage(name);
				store.setItem("", "empty");
				expect(store.getItem("")).toBe("empty");
				expect(store.length).toBe(1);
			});

			test("removeItem deletes one key and ignores an absent one", () => {
				const store = writtenFramePage().storage(name);
				store.setItem("a", "1");
				store.setItem("b", "2");
				store.removeItem("a");
				store.removeItem("missing");
				expect(store.getItem("a")).toBeNull();
				expect(store.getItem("b")).toBe("2");
				expect(store.length).toBe(1);
			});

			test("clear empties the store, which still works afterwards", () => {
				const store = writtenFramePage().storage(name);
				store.setItem("a", "1");
				store.setItem("b", "2");
				store.clear();
				expect(store.length).toBe(0);
				expect(store.getItem("a")).toBeNull();
				expect(store.key(0)).toBeNull();
				store.setItem("c", "3");
				expect(store.getItem("c")).toBe("3");
				expect(store.length).toBe(1);
			});

			test("key(i) lists every key once and is null out of range", () => {
				const store = writtenFramePage().storage(name);
				store.setItem("a", "1");
				store.setItem("b", "2");
				store.setItem("c", "3");
				store.removeItem("b");
				const keys = [store.key(0), store.key(1)];
				expect([...keys].sort()).toEqual(["a", "c"]);
				expect(store.key(2)).toBeNull();
				expect(store.key(-1)).toBeNull();
				expect(store.key(100)).toBeNull();
			});
		});
	}

	test("localStorage and sessionStorage are separate stores", () => {
		const frame = writtenFramePage();
		const local = frame.storage("localStorage");
		const session = frame.storage("sessionStorage");
		expect(local).not.toBe(session);
		local.setItem("a", "local");
		expect(session.getItem("a")).toBeNull();
		session.setItem("a", "session");
		expect(local.getItem("a")).toBe("local");
		session.clear();
		expect(local.getItem("a")).toBe("local");
		expect(local.length).toBe(1);
		expect(session.length).toBe(0);
	});

	test("two frame pages never share state", () => {
		const first = writtenFramePage();
		const second = writtenFramePage();
		first.setCookie("a=1");
		first.storage("localStorage").setItem("k", "v");
		expect(second.readCookie()).toBe("");
		expect(second.storage("localStorage").getItem("k")).toBeNull();
	});
});

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { isOpenableLink, resultProducesWidget } from "./mcp-app-frame";

describe("resultProducesWidget", () => {
	test("returns false for plain tool results with structured content but no widget metadata", () => {
		expect(
			resultProducesWidget({
				_meta: {
					some: "value",
				},
			}),
		).toBe(false);
	});

	test("returns true for MCP Apps widget metadata", () => {
		expect(
			resultProducesWidget({
				_meta: {
					ui: {
						resourceUri: "ui://widgets/ext-apps/example.html",
					},
				},
			}),
		).toBe(true);
	});

	test("returns true for OpenAI widget metadata", () => {
		expect(
			resultProducesWidget({
				_meta: {
					"openai/outputTemplate": "ui://widgets/apps-sdk/example.html",
				},
			}),
		).toBe(true);
	});

	test("returns false for helper-tool opt-out metadata", () => {
		expect(
			resultProducesWidget({
				_meta: {
					"waniwani/autoInjectResultText": false,
				},
			}),
		).toBe(false);
	});
});

describe("isOpenableLink", () => {
	// biome-ignore lint/suspicious/noExplicitAny: a minimal window for URL resolution
	const g = globalThis as any;
	const hadWindow = "window" in g;
	const originalWindow = g.window;
	beforeAll(() => {
		g.window = { location: { href: "https://host.example/page" } };
	});
	afterAll(() => {
		if (hadWindow) {
			g.window = originalWindow;
		} else {
			delete g.window;
		}
	});

	for (const url of [
		"https://partner.example/a?b=1",
		"http://partner.example/",
		"/contact",
		"mailto:contact@example.fr",
		"tel:+33100000000",
	]) {
		test(`opens ${url}`, () => {
			expect(isOpenableLink(url)).toBe(true);
		});
	}

	for (const url of [
		"javascript:alert(document.domain)",
		" JavaScript:alert(1)",
		"data:text/html,<script>alert(1)</script>",
		"vbscript:msgbox(1)",
		"file:///etc/passwd",
		"http://exa mple.com/",
	]) {
		test(`refuses ${url}`, () => {
			expect(isOpenableLink(url)).toBe(false);
		});
	}
});

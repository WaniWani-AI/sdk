/**
 * A widget resource is a whole HTML document. A host that writes it into its
 * iframe with `document.write` renders a fragment in quirks mode, where the
 * document fills the viewport and the widget reports the iframe's height.
 */

import { describe, expect, test } from "bun:test";
import { developmentHtml, productionHtml } from "../src/runtime/html.ts";

const production = productionHtml({
	serverUrl: "https://app.example",
	viewFile: "assets/quote-abc123.js",
	styleFile: "assets/style-def456.css",
});
const development = developmentHtml({ serverUrl: "http://localhost:3000", viewName: "quote" });

describe("widget HTML", () => {
	test("productionHtml starts with one doctype", () => {
		expect(production.startsWith("<!doctype html>\n")).toBe(true);
		expect(production.match(/<!doctype/gi)?.length).toBe(1);
	});

	test("developmentHtml starts with one doctype", () => {
		expect(development.startsWith("<!doctype html>\n")).toBe(true);
		expect(development.match(/<!doctype/gi)?.length).toBe(1);
	});

	test("the doctype comes before window.skybridge", () => {
		for (const html of [production, development]) {
			expect(html.indexOf("<!doctype")).toBe(0);
			expect(html.indexOf("window.skybridge")).toBeGreaterThan(0);
		}
	});
});

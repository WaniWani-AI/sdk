import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
	buildScopedPreflight,
	WIDGET_SCOPE,
} from "../../scripts/scoped-preflight";

const file = resolve(import.meta.dir, "../preflight-scoped.css");
const css = readFileSync(file, "utf-8");

describe("scoped preflight", () => {
	test("matches the installed tailwindcss preflight (run `bun scripts/scoped-preflight.ts` after a Tailwind bump)", () => {
		expect(css).toBe(buildScopedPreflight());
	});

	test("every selector is limited to the widget or to a shadow root", () => {
		const body = css.replace(/\/\*[\s\S]*?\*\//g, "");
		const selectors = [...body.matchAll(/([^{}]+)\{/g)]
			.map((m) => m[1].trim())
			.filter((head) => !head.startsWith("@"))
			.flatMap((head) => head.split(/,\n/).map((s) => s.trim()));
		expect(selectors.length).toBeGreaterThan(40);
		for (const selector of selectors) {
			expect(
				selector.startsWith(WIDGET_SCOPE) || selector.startsWith(":host"),
			).toBe(true);
		}
	});

	test("tailwind.css imports the scoped base layer, not the global one", () => {
		const entry = readFileSync(
			resolve(import.meta.dir, "../tailwind.css"),
			"utf-8",
		);
		expect(entry).toContain('@import "./preflight-scoped.css" layer(base);');
		expect(entry).not.toMatch(/@import "tailwindcss"[ ;]/);
	});
});

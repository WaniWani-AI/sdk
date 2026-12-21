import { describe, expect, test } from "bun:test";
import { OWNERSHIP_PAGE_HTML, securityTxt } from "./pages";

const ORIGIN = "https://sandbox.example.test";
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

function fieldsOf(text: string): Array<[string, string]> {
	return text
		.split(/\r?\n/)
		.filter((line) => line.length > 0 && !line.startsWith("#"))
		.map((line) => {
			const at = line.indexOf(":");
			expect(at).toBeGreaterThan(0);
			return [line.slice(0, at).toLowerCase(), line.slice(at + 1).trim()];
		});
}

function valuesOf(text: string, name: string): string[] {
	return fieldsOf(text)
		.filter(([field]) => field === name)
		.map(([, value]) => value);
}

describe("securityTxt", () => {
	for (const iso of [
		"2026-12-17T10:00:00.000Z",
		"2028-02-29T23:59:59.999Z",
		"2027-03-01T00:00:00.000Z",
		"2026-12-31T23:59:59.000Z",
	]) {
		test(`Expires is in the future and less than a year after ${iso}`, () => {
			const now = new Date(iso);
			const expires = valuesOf(securityTxt({ origin: ORIGIN, now }), "expires");
			expect(expires).toHaveLength(1);
			const at = Date.parse(expires[0]);
			expect(Number.isNaN(at)).toBe(false);
			expect(at).toBeGreaterThan(now.getTime());
			expect(at).toBeLessThan(now.getTime() + YEAR_MS);
		});
	}

	test("Expires is an RFC 3339 date-time", () => {
		const [expires] = valuesOf(
			securityTxt({ origin: ORIGIN, now: new Date("2026-12-17T10:00:00Z") }),
			"expires",
		);
		expect(expires).toMatch(
			/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/,
		);
	});

	test("Contact is a mailto or https URI", () => {
		const contacts = valuesOf(
			securityTxt({ origin: ORIGIN, now: new Date() }),
			"contact",
		);
		expect(contacts.length).toBeGreaterThanOrEqual(1);
		for (const contact of contacts) {
			expect(/^(mailto:|https:\/\/)/.test(contact)).toBe(true);
		}
	});

	test("Policy is an https URI", () => {
		const policies = valuesOf(
			securityTxt({ origin: ORIGIN, now: new Date() }),
			"policy",
		);
		expect(policies).toHaveLength(1);
		expect(new URL(policies[0]).protocol).toBe("https:");
	});

	test("Canonical is the file's own address on the given origin", () => {
		for (const origin of [ORIGIN, "http://127.0.0.1:3999"]) {
			expect(
				valuesOf(securityTxt({ origin, now: new Date() }), "canonical"),
			).toEqual([`${origin}/.well-known/security.txt`]);
		}
	});

	test("the same input always writes the same file", () => {
		const now = new Date("2027-06-01T12:00:00Z");
		expect(securityTxt({ origin: ORIGIN, now })).toBe(
			securityTxt({ origin: ORIGIN, now: new Date(now.getTime()) }),
		);
	});
});

describe("OWNERSHIP_PAGE_HTML", () => {
	test("is a plain HTML page with no script and no external resource", () => {
		const html = OWNERSHIP_PAGE_HTML.toLowerCase();
		expect(html).toStartWith("<!doctype html>");
		expect(html).not.toContain("<script");
		expect(html).not.toContain("<iframe");
		expect(html).not.toContain("<link");
		expect(html).not.toContain("<img");
	});
});

import { describe, expect, test } from "bun:test";
import {
	applyLinkTracking,
	type LinkTracking,
	parseLinkTracking,
} from "../link-tracking";

// The same cases as the app's `applyLinkTracking` tests, so the settings
// preview and the chat add the same parameters to the same links.

const PAGE = "https://www.example.fr/offres";
const ALL_LINKS =
	"utm_source=example.fr&utm_medium=referral&utm_campaign=ai-app";
const SAME_SITE = "utm_source=chat";
const BOTH: LinkTracking = { allLinks: ALL_LINKS, sameSiteLinks: SAME_SITE };
const ALL_ONLY: LinkTracking = { allLinks: ALL_LINKS, sameSiteLinks: "" };
const SAME_SITE_ONLY: LinkTracking = { allLinks: "", sameSiteLinks: SAME_SITE };

function apply(input: {
	href: string;
	linkTracking: LinkTracking;
	pageUrl?: string;
}) {
	return applyLinkTracking({
		href: input.href,
		pageUrl: input.pageUrl ?? PAGE,
		linkTracking: input.linkTracking,
	});
}

describe("applyLinkTracking: which parameters a link gets", () => {
	for (const [label, href, expected] of [
		[
			"an https link on another site gets allLinks",
			"https://www.example.org/",
			"https://www.example.org/?utm_source=example.fr&utm_medium=referral&utm_campaign=ai-app",
		],
		[
			"an http link on another site gets allLinks",
			"http://partner.com/a",
			"http://partner.com/a?utm_source=example.fr&utm_medium=referral&utm_campaign=ai-app",
		],
		[
			"a link on the page's own host gets sameSiteLinks instead of allLinks",
			"https://www.example.fr/contact",
			"https://www.example.fr/contact?utm_source=chat",
		],
		[
			"a sibling subdomain is another host and gets allLinks",
			"https://shop.example.fr/x",
			"https://shop.example.fr/x?utm_source=example.fr&utm_medium=referral&utm_campaign=ai-app",
		],
		[
			"the apex domain of a www page is another host and gets allLinks",
			"https://example.fr/x",
			"https://example.fr/x?utm_source=example.fr&utm_medium=referral&utm_campaign=ai-app",
		],
		[
			"the page's host written in capitals is still the same host",
			"https://WWW.EXAMPLE.FR/contact",
			"https://www.example.fr/contact?utm_source=chat",
		],
		[
			"the page's host over plain http is still the same host",
			"http://www.example.fr/contact",
			"http://www.example.fr/contact?utm_source=chat",
		],
		[
			"a root-relative link resolves against the page and counts as same-site",
			"/contact",
			"https://www.example.fr/contact?utm_source=chat",
		],
		[
			"a protocol-relative link to another site resolves against the page's scheme",
			"//partner.com/x",
			"https://partner.com/x?utm_source=example.fr&utm_medium=referral&utm_campaign=ai-app",
		],
		[
			"the parameters go before the fragment",
			"https://partner.com/page#pricing",
			"https://partner.com/page?utm_source=example.fr&utm_medium=referral&utm_campaign=ai-app#pricing",
		],
	] as const) {
		test(label, () => {
			expect(apply({ href, linkTracking: BOTH })).toBe(expected);
		});
	}

	test("a parameter the link already has keeps its own value and the others are appended", () => {
		const result = apply({
			href: "https://partner.com/?utm_source=newsletter",
			linkTracking: BOTH,
		});

		expect(result).toBe(
			"https://partner.com/?utm_source=newsletter&utm_medium=referral&utm_campaign=ai-app",
		);
		expect(new URL(result).searchParams.getAll("utm_source")).toEqual([
			"newsletter",
		]);
	});

	test("a parameter the link already has with an empty value is still the link's own", () => {
		const result = apply({
			href: "https://partner.com/?utm_source=",
			linkTracking: BOTH,
		});

		expect(new URL(result).searchParams.getAll("utm_source")).toEqual([""]);
		expect(new URL(result).searchParams.get("utm_medium")).toBe("referral");
	});

	test("a link that already carries every configured parameter comes back as the exact string it was", () => {
		const href = "https://Partner.com?utm_campaign=c&utm_medium=b&utm_source=a";

		expect(apply({ href, linkTracking: BOTH })).toBe(href);
	});

	for (const [label, href] of [
		["a valueless flag", "https://partner.com/search?ref"],
		["a value encoded with %20", "https://partner.com/search?q=hello%20world"],
		["a value holding a slash", "https://partner.com/login?next=/account"],
		["an apostrophe", "https://partner.com/search?q=it's"],
		["a comma-separated list", "https://partner.com/shop?ids=1,2,3"],
		["an equals sign inside a value", "https://partner.com/go?expr=a=b"],
		["a lowercase percent escape", "https://partner.com/search?q=%7euser"],
		["a trailing separator", "https://partner.com/search?a=1&"],
		["a plus meant as a literal plus", "https://partner.com/search?q=c++"],
	] as const) {
		test(`a link whose query holds ${label} keeps that query byte for byte ahead of the added parameters`, () => {
			const result = apply({
				href,
				linkTracking: { allLinks: "utm_source=a", sameSiteLinks: "" },
			});

			expect(result).toBe(`${href}&utm_source=a`);
		});
	}

	test("with an empty sameSiteLinks, a same-site link stays exactly as written even though allLinks is set", () => {
		expect(
			apply({
				href: "https://www.example.fr/contact",
				linkTracking: ALL_ONLY,
			}),
		).toBe("https://www.example.fr/contact");
	});

	test("with an empty sameSiteLinks, a relative link comes back relative and untouched", () => {
		expect(apply({ href: "/contact", linkTracking: ALL_ONLY })).toBe(
			"/contact",
		);
	});

	test("with an empty allLinks, a link on another site stays as written while same-site links are tagged", () => {
		expect(
			apply({ href: "https://partner.com/a", linkTracking: SAME_SITE_ONLY }),
		).toBe("https://partner.com/a");
		expect(
			apply({
				href: "https://www.example.fr/a",
				linkTracking: SAME_SITE_ONLY,
			}),
		).toBe("https://www.example.fr/a?utm_source=chat");
	});

	for (const [label, linkTracking] of [
		["both empty", { allLinks: "", sameSiteLinks: "" }],
		["both whitespace", { allLinks: "   ", sameSiteLinks: "\t" }],
		["both a lone separator", { allLinks: "?", sameSiteLinks: "&" }],
	] as const) {
		test(`${label} adds nothing to any link`, () => {
			expect(apply({ href: "https://partner.com/a", linkTracking })).toBe(
				"https://partner.com/a",
			);
			expect(apply({ href: "/contact", linkTracking })).toBe("/contact");
		});
	}
});

describe("applyLinkTracking: links that are never touched", () => {
	for (const [label, href] of [
		["a mailto link", "mailto:contact@example.fr"],
		["a tel link", "tel:+33100000000"],
		["a javascript link", "javascript:void(0)"],
		["an ftp link", "ftp://files.example.fr/a.pdf"],
		["an in-page anchor", "#section"],
		["an empty anchor", "#"],
		["an anchor after a leading space", " #section"],
		["an anchor after a leading newline and tab", "\n\t#section"],
		["an href that is not a URL", "https://exa mple.com/"],
	] as const) {
		test(`${label} comes back exactly as written`, () => {
			expect(apply({ href, linkTracking: BOTH })).toBe(href);
		});
	}
});

describe("applyLinkTracking: a link to the page the visitor is on, differing only by its hash", () => {
	for (const [label, pageUrl, href] of [
		[
			"the page's absolute address with a hash",
			PAGE,
			"https://www.example.fr/offres#faq",
		],
		["a root-relative path with a hash", PAGE, "/offres#faq"],
		[
			"the same query in the same order with a hash",
			"https://www.example.fr/offres?id=4&x=y",
			"https://www.example.fr/offres?id=4&x=y#faq",
		],
		[
			"another hash than the one the page shows",
			"https://www.example.fr/offres#top",
			"/offres#faq",
		],
		["the host written in capitals", PAGE, "https://WWW.EXAMPLE.FR/offres#faq"],
		["an explicit default port", PAGE, "https://www.example.fr:443/offres#faq"],
	] as const) {
		test(`${label} comes back exactly as written`, () => {
			expect(apply({ href, pageUrl, linkTracking: BOTH })).toBe(href);
		});
	}

	for (const [label, pageUrl, href, expected] of [
		[
			"the page itself without a hash",
			PAGE,
			"https://www.example.fr/offres",
			"https://www.example.fr/offres?utm_source=chat",
		],
		[
			"the page's path with another query and a hash",
			PAGE,
			"/offres?tab=2#faq",
			"https://www.example.fr/offres?tab=2&utm_source=chat#faq",
		],
		[
			"the page's path without the page's query, with a hash",
			"https://www.example.fr/offres?id=4",
			"/offres#faq",
			"https://www.example.fr/offres?utm_source=chat#faq",
		],
		[
			"the page's path with a trailing slash and a hash",
			PAGE,
			"/offres/#faq",
			"https://www.example.fr/offres/?utm_source=chat#faq",
		],
		[
			"the page's path over plain http with a hash",
			PAGE,
			"http://www.example.fr/offres#faq",
			"http://www.example.fr/offres?utm_source=chat#faq",
		],
		[
			"the page's path on another site with a hash",
			PAGE,
			"https://partner.com/offres#faq",
			"https://partner.com/offres?utm_source=example.fr&utm_medium=referral&utm_campaign=ai-app#faq",
		],
	] as const) {
		test(`${label} is another page and is tagged`, () => {
			expect(apply({ href, pageUrl, linkTracking: BOTH })).toBe(expected);
		});
	}
});

describe("applyLinkTracking: stored strings with stray separators", () => {
	for (const [label, allLinks] of [
		["a leading ?", "?utm_source=a"],
		["a leading &", "&utm_source=a"],
		["several leading separators", "?&&utm_source=a"],
		["surrounding whitespace", "  utm_source=a \n"],
		["whitespace around a leading ?", " ?utm_source=a "],
	] as const) {
		test(`${label} is ignored`, () => {
			expect(
				apply({
					href: "https://partner.com/",
					linkTracking: { allLinks, sameSiteLinks: "" },
				}),
			).toBe("https://partner.com/?utm_source=a");
		});
	}
});

describe("applyLinkTracking: {{page_url}}", () => {
	test("is replaced with the visitor's page address, URL-encoded, and decodes back to that address", () => {
		const pageUrl = "https://www.example.fr/offres?id=4&x=y";

		const result = apply({
			href: "https://partner.com/",
			pageUrl,
			linkTracking: { allLinks: "utm_content={{page_url}}", sameSiteLinks: "" },
		});

		expect(result).toBe(
			"https://partner.com/?utm_content=https%3A%2F%2Fwww.example.fr%2Foffres%3Fid%3D4%26x%3Dy",
		);
		expect(new URL(result).searchParams.get("utm_content")).toBe(pageUrl);
		expect(new URL(result).searchParams.has("x")).toBe(false);
	});

	test("a page address already holding percent escapes survives without being decoded once too often", () => {
		const pageUrl = "https://www.example.fr/a%20b?q=1%2B1";

		const result = apply({
			href: "https://partner.com/",
			pageUrl,
			linkTracking: { allLinks: "ref={{page_url}}", sameSiteLinks: "" },
		});

		expect(new URL(result).searchParams.get("ref")).toBe(pageUrl);
	});

	test("is filled in sameSiteLinks too, and every occurrence is replaced", () => {
		const result = apply({
			href: "/contact",
			linkTracking: {
				allLinks: "",
				sameSiteLinks: "from={{page_url}}&back={{page_url}}",
			},
		});

		const params = new URL(result).searchParams;
		expect(params.get("from")).toBe(PAGE);
		expect(params.get("back")).toBe(PAGE);
		expect(result).not.toContain("page_url");
	});
});

describe("parseLinkTracking", () => {
	for (const [label, raw] of [
		["null", null],
		["a string", "utm_source=a"],
		["an array", ["utm_source=a"]],
		["two empty strings", { allLinks: "", sameSiteLinks: "" }],
		["two lone separators", { allLinks: "?", sameSiteLinks: "&" }],
		[
			"whitespace and separators only",
			{ allLinks: "  ?& ", sameSiteLinks: "\t" },
		],
		["non-string fields", { allLinks: 3, sameSiteLinks: null }],
	] as const) {
		test(`${label} adds nothing`, () => {
			expect(parseLinkTracking(raw)).toBeUndefined();
		});
	}

	test("leading separators and surrounding whitespace are dropped from each string", () => {
		expect(
			parseLinkTracking({
				allLinks: " ?utm_source=a&utm_medium=b ",
				sameSiteLinks: "&ref=chat\n",
			}),
		).toEqual({
			allLinks: "utm_source=a&utm_medium=b",
			sameSiteLinks: "ref=chat",
		});
	});

	test("one filled string keeps the pair, and a missing one is an empty string", () => {
		expect(
			parseLinkTracking({ allLinks: ALL_LINKS, sameSiteLinks: "" }),
		).toEqual({
			allLinks: ALL_LINKS,
			sameSiteLinks: "",
		});
		expect(parseLinkTracking({ sameSiteLinks: SAME_SITE })).toEqual({
			allLinks: "",
			sameSiteLinks: SAME_SITE,
		});
	});
});

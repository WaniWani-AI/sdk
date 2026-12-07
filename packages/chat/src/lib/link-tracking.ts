/**
 * Query parameters the channel adds to the links in the conversation, as
 * `key=value&key=value` strings. `sameSiteLinks` goes on links to the host of
 * the page the chat runs on, `allLinks` on every other link. An empty string
 * adds nothing. Either string can hold `{{page_url}}`, which is replaced with
 * the address of the visitor's page.
 */
export interface LinkTracking {
	allLinks: string;
	sameSiteLinks: string;
}

/** Same variable the channel settings page inserts. */
export const LINK_TRACKING_PAGE_URL_VARIABLE = "{{page_url}}";

function trimParams(params: string): string {
	return params.trim().replace(/^[?&]+/, "");
}

/** The `linkTracking` of a `/config` response, or `undefined` when it adds nothing. */
export function parseLinkTracking(raw: unknown): LinkTracking | undefined {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return undefined;
	}
	const { allLinks, sameSiteLinks } = raw as Record<string, unknown>;
	const all = typeof allLinks === "string" ? trimParams(allLinks) : "";
	const sameSite =
		typeof sameSiteLinks === "string" ? trimParams(sameSiteLinks) : "";
	if (!all && !sameSite) {
		return undefined;
	}
	return { allLinks: all, sameSiteLinks: sameSite };
}

/**
 * `href` with the channel's parameters added. A parameter the link already has
 * keeps its own value, the link's query stays byte for byte ahead of the added
 * parameters, and anything other than an http(s) link to another page comes
 * back exactly as written.
 */
export function applyLinkTracking(input: {
	href: string;
	pageUrl: string;
	linkTracking: LinkTracking;
}): string {
	const { href, pageUrl, linkTracking } = input;
	if (href.trim().startsWith("#")) {
		return href;
	}
	let page: URL;
	let link: URL;
	try {
		page = new URL(pageUrl);
		link = new URL(href, page);
	} catch {
		return href;
	}
	if (link.protocol !== "http:" && link.protocol !== "https:") {
		return href;
	}
	if (isAnchorOnPage(link, page)) {
		return href;
	}

	const params = trimParams(
		link.host === page.host
			? linkTracking.sameSiteLinks
			: linkTracking.allLinks,
	);
	if (!params) {
		return href;
	}

	const filled = params.replaceAll(
		LINK_TRACKING_PAGE_URL_VARIABLE,
		encodeURIComponent(page.href),
	);
	const additions: string[] = [];
	for (const [key, value] of new URLSearchParams(filled)) {
		if (!key || link.searchParams.has(key)) {
			continue;
		}
		additions.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
	}
	if (additions.length === 0) {
		return href;
	}

	const ownQuery = rawQuery(href);
	const query = ownQuery
		? `${ownQuery}&${additions.join("&")}`
		: additions.join("&");
	return `${link.origin}${link.pathname}?${query}${link.hash}`;
}

/**
 * Adds the channel's parameters to an anchor in place, against the current
 * page address. Safe to call again on the same anchor: a parameter the link
 * already carries is never added twice.
 */
export function tagAnchor(
	anchor: HTMLAnchorElement,
	linkTracking: LinkTracking,
): void {
	const href = anchor.getAttribute("href");
	if (!href) {
		return;
	}
	const tagged = applyLinkTracking({
		href,
		pageUrl: window.location.href,
		linkTracking,
	});
	if (tagged !== href) {
		anchor.setAttribute("href", tagged);
	}
}

function rawQuery(href: string): string {
	const withoutHash = href.trim().split("#")[0] ?? "";
	const queryStart = withoutHash.indexOf("?");
	return queryStart === -1 ? "" : withoutHash.slice(queryStart + 1);
}

function isAnchorOnPage(link: URL, page: URL): boolean {
	return (
		link.hash !== "" &&
		link.origin === page.origin &&
		link.pathname === page.pathname &&
		link.search === page.search
	);
}

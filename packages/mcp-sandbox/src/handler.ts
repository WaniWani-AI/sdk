import { OWNERSHIP_PAGE_HTML, securityTxt } from "./pages.js";
import {
	FRAME_PAGE_HTML,
	FRAME_PAGE_PATH,
	INNER_FRAME_SANDBOX_TOKENS,
	PROXY_PAGE_HTML,
} from "./proxy-page.js";

/** The path of the proxy page. The chat's `mcp.sandboxUrl` points here. */
export const PROXY_PAGE_PATH = "/proxy";
export const SECURITY_TXT_PATH = "/.well-known/security.txt";

/**
 * The dashboards that may frame the proxy page, when the
 * `MCP_SANDBOX_FRAME_ANCESTORS` variable is not set.
 */
export const DEFAULT_FRAME_ANCESTORS = [
	"https://app.waniwani.ai",
	"https://eu.app.waniwani.ai",
];

export type SandboxConfig = {
	/** Origins allowed to frame the proxy page (CSP `frame-ancestors`). */
	frameAncestors: string[];
};

/**
 * Parses the space-separated origins of `MCP_SANDBOX_FRAME_ANCESTORS`.
 * Each entry must be a bare origin (`https://app.example.com`,
 * `http://localhost:3000`): a path, a wildcard or a keyword is refused, so a
 * typo can never open the page to every site.
 */
export function parseFrameAncestors(value: string | undefined): string[] {
	if (value === undefined || value.trim().length === 0) {
		return DEFAULT_FRAME_ANCESTORS;
	}
	return value
		.trim()
		.split(/\s+/)
		.map((entry) => {
			let url: URL;
			try {
				url = new URL(entry);
			} catch {
				throw new Error(
					`MCP_SANDBOX_FRAME_ANCESTORS: "${entry}" is not an origin`,
				);
			}
			const isHttp = url.protocol === "https:" || url.protocol === "http:";
			const isPlainHost = /^[a-z0-9.-]+$/i.test(url.hostname);
			if (!isHttp || !isPlainHost || url.origin !== entry) {
				throw new Error(
					`MCP_SANDBOX_FRAME_ANCESTORS: "${entry}" is not an origin`,
				);
			}
			return url.origin;
		});
}

const COMMON_HEADERS = {
	"Referrer-Policy": "no-referrer",
	"X-Content-Type-Options": "nosniff",
};

/**
 * The CSP of the proxy page: who may frame it, no plugins, and its child
 * frame may hold only the frame page of this host. A widget that navigates
 * its own frame to another address is refused, so it cannot carry data out
 * in a URL.
 */
export function proxyPageCsp(input: {
	config: SandboxConfig;
	sandboxOrigin: string;
}): string {
	return [
		`frame-ancestors ${input.config.frameAncestors.join(" ")}`,
		"object-src 'none'",
		`frame-src ${input.sandboxOrigin}${FRAME_PAGE_PATH}`,
	].join("; ");
}

/**
 * The CSP of the frame page, which becomes the widget's document. Its
 * ancestors are the proxy page on this host and the dashboard. The `sandbox`
 * directive keeps the origin opaque even when something frames the page
 * without a sandbox attribute. The header holds only what is the same for
 * every widget: the per-widget policy (scripts, styles, network calls, forms)
 * comes from the widget's declared domains, as a meta tag the proxy page
 * writes first in the widget HTML.
 */
export function framePageCsp(input: {
	config: SandboxConfig;
	sandboxOrigin: string;
}): string {
	return [
		`frame-ancestors ${input.sandboxOrigin} ${input.config.frameAncestors.join(" ")}`,
		"object-src 'none'",
		`sandbox ${INNER_FRAME_SANDBOX_TOKENS.join(" ")}`,
	].join("; ");
}

const PLAIN_PAGE_CSP =
	"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

function respond(input: {
	request: Request;
	status: number;
	body: string;
	headers: Record<string, string>;
}): Response {
	const body = input.request.method === "HEAD" ? null : input.body;
	return new Response(body, {
		status: input.status,
		headers: { ...COMMON_HEADERS, ...input.headers },
	});
}

/** Builds the request handler of the sandbox host. */
export function createRequestHandler(
	config: SandboxConfig,
): (request: Request) => Response {
	return (request) => {
		if (request.method !== "GET" && request.method !== "HEAD") {
			return respond({
				request,
				status: 405,
				body: "Method not allowed\n",
				headers: {
					Allow: "GET, HEAD",
					"Content-Type": "text/plain; charset=utf-8",
					"Cache-Control": "no-store",
				},
			});
		}

		const url = new URL(request.url);
		switch (url.pathname) {
			case PROXY_PAGE_PATH:
				return respond({
					request,
					status: 200,
					body: PROXY_PAGE_HTML,
					headers: {
						"Content-Type": "text/html; charset=utf-8",
						"Cache-Control": "no-store",
						"Content-Security-Policy": proxyPageCsp({
							config,
							sandboxOrigin: url.origin,
						}),
					},
				});
			case FRAME_PAGE_PATH:
				return respond({
					request,
					status: 200,
					body: FRAME_PAGE_HTML,
					headers: {
						"Content-Type": "text/html; charset=utf-8",
						"Cache-Control": "no-store",
						"Content-Security-Policy": framePageCsp({
							config,
							sandboxOrigin: url.origin,
						}),
					},
				});
			case "/":
				return respond({
					request,
					status: 200,
					body: OWNERSHIP_PAGE_HTML,
					headers: {
						"Content-Type": "text/html; charset=utf-8",
						"Cache-Control": "public, max-age=3600",
						"Content-Security-Policy": PLAIN_PAGE_CSP,
					},
				});
			case SECURITY_TXT_PATH:
				return respond({
					request,
					status: 200,
					body: securityTxt({ origin: url.origin, now: new Date() }),
					headers: {
						"Content-Type": "text/plain; charset=utf-8",
						"Cache-Control": "public, max-age=3600",
						"Content-Security-Policy": PLAIN_PAGE_CSP,
					},
				});
			default:
				return respond({
					request,
					status: 404,
					body: "Not found\n",
					headers: {
						"Content-Type": "text/plain; charset=utf-8",
						"Cache-Control": "no-store",
						"Content-Security-Policy": PLAIN_PAGE_CSP,
					},
				});
		}
	};
}

/** The handler the Vercel function and the local server use. */
export const handleRequest = createRequestHandler({
	frameAncestors: parseFrameAncestors(process.env.MCP_SANDBOX_FRAME_ANCESTORS),
});

/** Who answers for this host, and where to report a problem with it. */
export const SECURITY_CONTACT = "mailto:security@waniwani.ai";
export const SECURITY_POLICY_URL = "https://app.waniwani.ai/security";

/**
 * RFC 9116 asks for an `Expires` less than a year away. The function writes it
 * on each request, so the file never goes stale.
 */
const SECURITY_TXT_LIFETIME_DAYS = 180;

/** The plain page at `/`: what this host is, for a customer IT reviewer who finds it in a log. */
export const OWNERSHIP_PAGE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>sandbox.waniwani.tools</title>
</head>
<body>
<h1>sandbox.waniwani.tools</h1>
<p>Waniwani operates this host. It serves the sandbox pages that show MCP App widgets in past conversations on the Waniwani dashboard (app.waniwani.ai and eu.app.waniwani.ai).</p>
<p>These pages set no cookie and store nothing. The dashboard sends no widget and no conversation data to this host: it gives them to the sandbox page inside the browser of the person who views them.</p>
<p>The widget code then runs as its developer wrote it, with a Content Security Policy built from the domains its developer declared: its requests and loaded resources go only to those domains. It cannot move its frame to another address, and a form it sends does not leave its frame: the browser refuses it and no data is sent. It never gets the cookies or the session of the dashboard.</p>
<p>To report a security problem, email <a href="${SECURITY_CONTACT}">security@waniwani.ai</a>. Our policy: <a href="${SECURITY_POLICY_URL}">${SECURITY_POLICY_URL}</a>.</p>
</body>
</html>
`;

/** The RFC 9116 `security.txt` for this host. */
export function securityTxt(input: { origin: string; now: Date }): string {
	const expires = new Date(input.now.getTime());
	expires.setUTCDate(expires.getUTCDate() + SECURITY_TXT_LIFETIME_DAYS);
	return [
		`Contact: ${SECURITY_CONTACT}`,
		`Expires: ${expires.toISOString()}`,
		`Policy: ${SECURITY_POLICY_URL}`,
		`Canonical: ${input.origin}/.well-known/security.txt`,
		"Preferred-Languages: en, fr",
		"",
	].join("\n");
}

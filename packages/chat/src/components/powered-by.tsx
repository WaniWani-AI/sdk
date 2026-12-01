"use client";

import { useTranslation } from "../i18n";
import { DEFAULT_API_URL, platformEndpoint } from "../lib/api-url";
import { cn } from "../lib/utils";
import { PARTS } from "../parts";

const LOGO_PATH = "/assets/waniwani-logo.svg";
const HREF = "https://waniwani.ai";

// The platform that serves the chat API serves the logo too. An API off the platform mount (a
// self-hosted runtime, a proxy route) serves none, so it falls back to the default API.
const logoUrl = (api: string | undefined): string =>
	platformEndpoint(api ?? DEFAULT_API_URL, LOGO_PATH) ??
	`${new URL(DEFAULT_API_URL).origin}${LOGO_PATH}`;

/**
 * Small "powered by Waniwani" link rendered under the chat input. Mirrors
 * the attribution pattern of other embedded chat widgets and links back to
 * the Waniwani site.
 */
export function PoweredBy({ api }: { api?: string }) {
	const { t } = useTranslation();
	return (
		<a
			href={HREF}
			target="_blank"
			rel="noopener noreferrer"
			className={cn(
				PARTS.poweredBy,
				"ww:flex ww:items-center ww:gap-1.5 ww:whitespace-nowrap ww:text-[length:var(--ww-disclaimer-size)] ww:text-[color:var(--ww-disclaimer-fg)] ww:opacity-70 ww:hover:opacity-100 ww:transition-opacity",
			)}
		>
			<span>{t.poweredBy.label}</span>
			<img
				src={logoUrl(api)}
				alt={t.poweredBy.logoAlt}
				width={72}
				height={10}
				data-waniwani-logo=""
				className="ww:h-2.5 ww:w-auto"
			/>
		</a>
	);
}

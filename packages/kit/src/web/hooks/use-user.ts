import { host, type UserAgent, type UserState, useStore } from "./shared.js";

/**
 * The user's locale in BCP 47 form (`fr_FR` and `en-us` arrive as `fr-FR` and
 * `en-US`; anything unreadable as `en-US`) and their device.
 */
export function useUser(): UserState {
	const raw = useStore(host().stores.locale);
	const userAgent = useStore(host().stores.userAgent) as UserAgent;
	let locale = "en-US";
	try {
		locale = new Intl.Locale(raw.replace(/_/g, "-")).toString();
	} catch {
		// Keep the default.
	}
	return { locale, userAgent };
}

"use client";

import {
	type Consent,
	getConsent,
	onConsentChange,
	parseConsent,
	setConsent,
} from "@waniwani/core/shared/consent";
import {
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";

// Layout effects warn during a server render.
const useIsomorphicLayoutEffect =
	typeof window === "undefined" ? useEffect : useLayoutEffect;

const onServer = (): Consent => "granted";

/** The consent state in force, re-rendering when it changes. */
export function useConsent(): Consent {
	return useSyncExternalStore(onConsentChange, getConsent, onServer);
}

function applyProp(consent: Consent | undefined): void {
	if (consent !== undefined && typeof window !== "undefined") {
		setConsent(parseConsent(consent));
	}
}

/**
 * Applies a `consent` prop on mount and when its value changes, so a later
 * `setConsent()` call is not undone by a re-render. The first value is applied
 * during the first render, before anything under this component reads storage.
 */
export function useConsentProp(consent: Consent | undefined): void {
	useState(() => applyProp(consent));
	const applied = useRef(consent);
	useIsomorphicLayoutEffect(() => {
		if (applied.current !== consent) {
			applied.current = consent;
			applyProp(consent);
		}
	}, [consent]);
}

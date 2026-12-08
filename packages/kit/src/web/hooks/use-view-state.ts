import { type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { VIEW_CONTEXT_KEY } from "../host.js";
import { host, type UnknownObject, useStore } from "./shared.js";

function withoutViewContext<T>(state: T | null): T | null {
	if (state === null || state === undefined) return null;
	const { [VIEW_CONTEXT_KEY]: _, ...rest } = state as UnknownObject;
	return rest as T;
}

/** The host's view context, carried over onto the next state the widget sets. */
function keepViewContext(next: UnknownObject | null): UnknownObject | null {
	if (next === null) return null;
	const current = host().stores.viewState.getSnapshot();
	if (current !== null && current !== undefined && VIEW_CONTEXT_KEY in current) {
		return { ...next, [VIEW_CONTEXT_KEY]: current[VIEW_CONTEXT_KEY] };
	}
	return next;
}

/**
 * Per-widget state that survives a re-render and a reload, and that the model
 * sees. In ChatGPT it is the widget state ChatGPT keeps; elsewhere it is kept in
 * the frame's `localStorage` and sent to the host as model context.
 */
export function useWidgetState<T extends UnknownObject>(
	defaultState: T | (() => T),
): readonly [T, (state: SetStateAction<T>) => void];
export function useWidgetState<T extends UnknownObject>(
	defaultState?: T | (() => T | null) | null,
): readonly [T | null, (state: SetStateAction<T | null>) => void];
export function useWidgetState<T extends UnknownObject>(
	defaultState?: T | (() => T | null) | null,
): readonly [T | null, (state: SetStateAction<T | null>) => void] {
	const fromHost = useStore(host().stores.viewState) as T | null;
	const [state, setLocal] = useState<T | null>(() => {
		if (fromHost !== null) return withoutViewContext(fromHost);
		return typeof defaultState === "function" ? defaultState() : (defaultState ?? null);
	});
	const mounted = useRef<T | null | undefined>(state);

	useEffect(() => {
		mounted.current = state;
		return () => {
			mounted.current = undefined;
		};
	}, [state]);

	useEffect(() => {
		if (fromHost !== null) setLocal(withoutViewContext(fromHost));
	}, [fromHost]);

	const setState = useCallback((next: SetStateAction<T | null>) => {
		const previous = mounted.current;
		if (previous === undefined) return;
		const value = typeof next === "function" ? next(previous) : next;
		const toSet = keepViewContext(value);
		mounted.current = value;
		setLocal(value);
		if (toSet !== null) host().setViewState(toSet);
	}, []);

	return [state, setState] as const;
}

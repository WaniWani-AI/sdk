// The first sign that a visitor is about to use the chat: a pointer press, a
// focus or a key press inside one of the chat's shadow roots, or a call from
// the page (`open()`, `sendMessage()`, ...). Work that only a visitor who
// chats needs, such as loading the markdown renderer, starts here, so a
// visitor who never touches the chat never pays for it.

// `focusin` covers keyboard navigation onto the composer, `keydown` typing,
// `pointerdown` clicks and taps on the composer, a suggestion or the launcher.
const INTENT_EVENTS = ["pointerdown", "focusin", "keydown"] as const;

export interface ChatIntent {
	/** Fires the intent on the first pointer press, focus or key press inside `root`. */
	watch: (root: EventTarget) => void;
	/** Fires the intent from code: a chat method the page called. */
	fire: () => void;
	/**
	 * Runs `listener` once, on the first intent. If the intent has already
	 * fired, runs it at once. Returns its unsubscribe function.
	 */
	onIntent: (listener: () => void) => () => void;
	/** Removes every listener it added. */
	destroy: () => void;
}

export function createChatIntent(): ChatIntent {
	let fired = false;
	const listeners = new Set<() => void>();
	const watched: EventTarget[] = [];

	const unwatch = () => {
		for (const root of watched) {
			for (const type of INTENT_EVENTS) {
				root.removeEventListener(type, fire, true);
			}
		}
		watched.length = 0;
	};

	function fire(): void {
		if (fired) {
			return;
		}
		fired = true;
		unwatch();
		for (const listener of listeners) {
			try {
				listener();
			} catch (err) {
				console.warn("[Waniwani] A chat intent listener failed:", err);
			}
		}
		listeners.clear();
	}

	return {
		watch(root) {
			if (fired) {
				return;
			}
			watched.push(root);
			for (const type of INTENT_EVENTS) {
				root.addEventListener(type, fire, true);
			}
		},
		fire,
		onIntent(listener) {
			if (fired) {
				listener();
				return () => {};
			}
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		destroy() {
			unwatch();
			listeners.clear();
		},
	};
}

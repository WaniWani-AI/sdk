// ============================================================================
// The element around the chat, and the light-DOM CSS it gets.
//
// The script mounts into the page's `[data-waniwani-embed]` element.
// `WaniwaniChat` renders its own wrapper (`[data-waniwani-container]`) that
// plays the same part. Both go through the functions below, so the container's
// size, card shape, chrome and the appearance vars bridged onto it are one
// implementation, not two that can drift.
// ============================================================================

import type { EmbedConfig } from "./config";
import { DEFAULT_EMBED_HEIGHT } from "./config";

/** Marks a container the script created (vs. one the customer placed). */
export const AUTO_MARKER_ATTR = "data-waniwani-auto";

/**
 * `WaniwaniChat`'s wrapper. `"inline"` around the inline chat, `"composer"`
 * around the in-flow composer.
 */
export const CONTAINER_ATTR = "data-waniwani-container";

const SIZING_STYLE_ID = "waniwani-chat-sizing";
const STRUCTURAL_STYLE_ID = "waniwani-chat-defaults";
const CHROME_STYLE_ID = "waniwani-chat-chrome";
const AUTO_CARD_STYLE_ID = "waniwani-chat-auto-card";
const COMPOSER_AUTO_STYLE_ID = "waniwani-chat-composer-auto";

// An inline container: the script's, or `WaniwaniChat`'s wrapper.
const INLINE = `[data-waniwani-embed],[${CONTAINER_ATTR}="inline"]`;

// Sizing default, so a bare `<div data-waniwani-embed>` (or the one the script
// auto-creates) is bounded out of the box instead of growing with content.
// `:where()` keeps specificity at 0, so any author rule wins. `data-height`
// sets it with an inline style. `WaniwaniChat`'s wrapper is left out: it fills
// the parent the host already sized, as the script's own host element does.
const SIZING_DEFAULTS_CSS = `:where([data-waniwani-embed]){height:${DEFAULT_EMBED_HEIGHT}}`;

// Card shape, applied only when a preset is chosen. No `background`: the chat
// draws its own through `--ww-color-background`, which follows the preset.
const STRUCTURAL_DEFAULTS_CSS = `:where(${INLINE}){border-radius:var(--ww-radius,16px);overflow:hidden}`;

// Chrome (border, shadow). The vars default to no-ops, so it shows nothing
// until `appearance.variables.borderWidth` / `boxShadow` or `--ww-*` are set.
// On the container rather than the chat root, because the container's
// `overflow:hidden` would clip a shadow drawn inside.
const CONTAINER_CHROME_CSS = `:where(${INLINE}){border-style:solid;border-width:var(--ww-border-width,0);border-color:var(--ww-border,transparent);box-shadow:var(--ww-shadow,none)}`;

// A container the script created presents as a centered card with a subtle
// border and shadow. After the chrome rule, so its defaults win the tie.
const AUTO_CARD_CSS = `:where([data-waniwani-embed][data-waniwani-auto]){width:100%;max-width:28rem;margin-inline:auto;border-radius:var(--ww-radius,16px);overflow:hidden;border-style:solid;border-width:var(--ww-border-width,1px);border-color:var(--ww-border,rgba(0,0,0,0.1));box-shadow:var(--ww-shadow,0 10px 30px rgba(0,0,0,0.08))}`;

// A composer container the script created: bounded and centered, no chrome
// (the composer draws its own) and no height (it is content-sized).
const COMPOSER_AUTO_CSS = `:where([data-waniwani-embed][data-waniwani-auto]){width:100%;max-width:40rem;margin-inline:auto}`;

function ensureStyle(id: string, css: string): void {
	if (typeof document === "undefined" || document.getElementById(id)) {
		return;
	}
	const style = document.createElement("style");
	style.id = id;
	style.textContent = css;
	document.head.appendChild(style);
}

/** A bare number is pixels; any other CSS length passes through. */
export function normalizeHeight(value: string): string {
	return /^\d+$/.test(value.trim()) ? `${value.trim()}px` : value.trim();
}

function setVar(el: HTMLElement, name: string, value: string | undefined) {
	if (value === undefined) {
		el.style.removeProperty(name);
	} else {
		el.style.setProperty(name, value);
	}
}

/**
 * Mirror the container-level appearance vars onto the container. Border,
 * radius and shadow are drawn there, and a chat root can't push a var up to
 * its ancestor. Colors stay on the chat root. Unset values are removed, so a
 * re-render without them clears what an earlier one set.
 */
export function applyContainerAppearance(
	container: Element,
	config: EmbedConfig,
): void {
	if (!(container instanceof HTMLElement)) {
		return;
	}
	const vars = config.appearance?.variables;
	setVar(
		container,
		"--ww-border-width",
		typeof vars?.borderWidth === "number" ? `${vars.borderWidth}px` : undefined,
	);
	setVar(
		container,
		"--ww-radius",
		typeof vars?.borderRadius === "number"
			? `${vars.borderRadius}px`
			: undefined,
	);
	setVar(container, "--ww-border", vars?.borderColor || undefined);
	setVar(container, "--ww-shadow", vars?.boxShadow || undefined);
}

/** Size, card shape, chrome and appearance vars of an inline container. */
export function prepareInlineContainer(
	container: Element,
	config: EmbedConfig,
): void {
	ensureStyle(SIZING_STYLE_ID, SIZING_DEFAULTS_CSS);
	if (container instanceof HTMLElement) {
		if (config.height) {
			container.style.height = normalizeHeight(config.height);
		} else if (container.hasAttribute(CONTAINER_ATTR)) {
			container.style.height = "100%";
		}
	}
	// Card shape is opt-in through a preset; without one the container keeps
	// the host's own shape.
	if (config.appearance?.theme) {
		ensureStyle(STRUCTURAL_STYLE_ID, STRUCTURAL_DEFAULTS_CSS);
	}
	ensureStyle(CHROME_STYLE_ID, CONTAINER_CHROME_CSS);
	if (container.hasAttribute(AUTO_MARKER_ATTR)) {
		ensureStyle(AUTO_CARD_STYLE_ID, AUTO_CARD_CSS);
	}
	applyContainerAppearance(container, config);
}

/**
 * A composer container: no sizing default and no chrome, since the composer
 * is content-sized and draws its own box. The appearance vars are still
 * bridged so `boxShadow` / `borderColor` reach the composer.
 */
export function prepareComposerContainer(
	container: Element,
	config: EmbedConfig,
): void {
	if (container.hasAttribute(AUTO_MARKER_ATTR)) {
		ensureStyle(COMPOSER_AUTO_STYLE_ID, COMPOSER_AUTO_CSS);
	}
	applyContainerAppearance(container, config);
}

/** The `css` option as a `<link>`, or null for a missing or unsafe URL. */
export function createCustomCssLink(
	url: string | undefined,
): HTMLLinkElement | null {
	if (!url) {
		return null;
	}
	try {
		const cssUrl = new URL(url, window.location.href);
		if (cssUrl.protocol !== "https:" && cssUrl.protocol !== "http:") {
			console.warn(
				"[Waniwani] Custom CSS URL must use http or https protocol.",
			);
			return null;
		}
		const link = document.createElement("link");
		link.rel = "stylesheet";
		link.href = cssUrl.href;
		return link;
	} catch {
		console.warn("[Waniwani] Invalid custom CSS URL:", url);
		return null;
	}
}

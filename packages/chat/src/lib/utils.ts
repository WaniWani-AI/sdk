import { type ClassValue, clsx } from "clsx";

/**
 * Joins class names. No conflict resolution: when two utilities set the same
 * property, the stylesheet's order decides, in React and in `embed.js` alike.
 * `embed.js` has always joined classes this way, so a component renders the
 * same classes, and looks the same, on both surfaces. Override a slot with a
 * part class or `classNames`, which load in a later layer, not by passing a
 * second `ww:` utility for the same property.
 */
export function cn(...inputs: ClassValue[]) {
	return clsx(inputs);
}

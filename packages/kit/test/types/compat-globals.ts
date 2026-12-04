/**
 * Widget code written for 1.x reads the page globals with these types. It is
 * compiled by `tsconfig.templates.json`, the way an app compiles against the
 * published `@waniwani/kit/web`.
 */

import "@waniwani/kit/web";

/** The server's own URL, read with no optional chaining as 1.x typed it. */
export const apiUrl = (path: string): string => `${window.skybridge.serverUrl}${path}`;

export const hostType: string = window.skybridge.hostType;

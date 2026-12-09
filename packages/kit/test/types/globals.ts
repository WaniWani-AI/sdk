/**
 * Widget code reads the server URL with these types. It is compiled by
 * `tsconfig.templates.json`, the way an app compiles against the published
 * `@waniwani/kit/web`.
 */

import { getServerUrl, useServerUrl } from "@waniwani/kit/web";

export const apiUrl = (path: string): string => `${getServerUrl()}${path}`;

export const useApiUrl = (path: string): string => `${useServerUrl()}${path}`;

/** The page global is optional: a page opened outside the widget HTML has none. */
export const hostType: string | undefined = window.waniwani?.hostType;

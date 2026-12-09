/**
 * The generated project's tsconfig: the project's own settings, with the
 * changes the generated layout needs.
 */

import { describe, expect, test } from "bun:test";
import { generateTsconfig } from "../cli/codegen.ts";

type Tsconfig = { compilerOptions: { paths: Record<string, string[]> } };

describe("generated tsconfig", () => {
	test("the project's own paths stay, and nothing is added to them", () => {
		const { compilerOptions } = generateTsconfig() as Tsconfig;
		expect(compilerOptions.paths).toEqual({ "@/*": ["./src/*"] });
	});
});

// `tailwind-merge`, replaced in both bundles (React and embed.js) by a plain
// join. The widget's own `cn()` joins classes without it; this stub covers the
// dependencies that import it (streamdown), so they render the same classes on
// both surfaces. See `src/lib/utils.ts`.
export function twMerge(...args: string[]) {
	return args.filter(Boolean).join(" ");
}
export function extendTailwindMerge() {
	return twMerge;
}

/**
 * What the widget shows, described for the model.
 *
 * Each `<DataLLM content="...">` adds a line to a tree (nested under any
 * enclosing `<DataLLM>`). The tree is written as an indented list into the
 * widget state under `__view_context`, which the host hands the model with the
 * next turn, so the model knows what the user is looking at without a tool
 * call. The `data-llm="..."` attribute on any JSX element is rewritten into this
 * component at build time by the kit's Vite plugin.
 */

import { createContext, type ReactNode, useContext, useEffect, useId } from "react";
import { Host, VIEW_CONTEXT_KEY } from "./host.js";

type Node = { id: string; parentId: string | null; content: string };

const nodes = new Map<string, Node>();

function describe(): string {
	const byParent = new Map<string | null, Node[]>();
	for (const node of nodes.values()) {
		const list = byParent.get(node.parentId) ?? [];
		list.push(node);
		byParent.set(node.parentId, list);
	}
	for (const list of byParent.values()) list.sort((a, b) => a.id.localeCompare(b.id));

	const lines: string[] = [];
	const walk = (parentId: string | null, depth: number) => {
		for (const child of byParent.get(parentId) ?? []) {
			if (child.content?.trim()) lines.push(`${"  ".repeat(depth)}- ${child.content.trim()}`);
			walk(child.id, depth + 1);
		}
	};
	walk(null, 0);
	return lines.join("\n");
}

function changed(): void {
	const description = describe();
	Host.get().setViewState((previous) => ({ ...previous, [VIEW_CONTEXT_KEY]: description }));
}

const ParentId = createContext<string | null>(null);

/** Pass no `content` to group the nodes under it without a line of its own. */
export function DataLLM({ content, children }: { content?: string | null; children?: ReactNode }) {
	const parentId = useContext(ParentId);
	const id = useId();
	useEffect(() => {
		if (content) {
			nodes.set(id, { id, parentId, content });
		} else {
			nodes.delete(id);
		}
		changed();
		return () => {
			nodes.delete(id);
			changed();
		};
	}, [id, parentId, content]);
	return <ParentId.Provider value={id}>{children}</ParentId.Provider>;
}

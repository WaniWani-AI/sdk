import { describe, expect, spyOn, test } from "bun:test";
import { Window } from "happy-dom";
import { createChatIntent } from "../chat-intent";

const win = new Window({ url: "https://shop.example.com" });

function shadowRoot(): ShadowRoot {
	const host = win.document.createElement("div");
	win.document.body.appendChild(host);
	return host.attachShadow({ mode: "open" }) as unknown as ShadowRoot;
}

function press(root: ShadowRoot, type: string): void {
	const target = win.document.createElement("button");
	(root as unknown as { appendChild: (n: unknown) => void }).appendChild(
		target,
	);
	target.dispatchEvent(new win.Event(type, { bubbles: true, composed: true }));
}

describe("chat intent", () => {
	for (const type of ["pointerdown", "focusin", "keydown"]) {
		test(`fires once on the first ${type} inside a watched root`, () => {
			const intent = createChatIntent();
			const root = shadowRoot();
			let calls = 0;
			intent.onIntent(() => {
				calls += 1;
			});
			intent.watch(root);

			press(root, type);
			press(root, type);
			intent.fire();

			expect(calls).toBe(1);
		});
	}

	test("ignores events outside the watched roots", () => {
		const intent = createChatIntent();
		intent.watch(shadowRoot());
		let calls = 0;
		intent.onIntent(() => {
			calls += 1;
		});

		const outside = win.document.createElement("input");
		win.document.body.appendChild(outside);
		outside.dispatchEvent(new win.Event("focusin", { bubbles: true }));

		expect(calls).toBe(0);
	});

	test("fires from code, and runs a late listener at once", () => {
		const intent = createChatIntent();
		intent.fire();
		let calls = 0;
		intent.onIntent(() => {
			calls += 1;
		});
		expect(calls).toBe(1);
	});

	test("a failing listener does not stop the others", () => {
		const warn = spyOn(console, "warn").mockImplementation(() => {});
		const intent = createChatIntent();
		let ran = false;
		intent.onIntent(() => {
			throw new Error("boom");
		});
		intent.onIntent(() => {
			ran = true;
		});
		intent.fire();
		expect(ran).toBe(true);
		expect(warn).toHaveBeenCalledTimes(1);
		warn.mockRestore();
	});

	test("destroy stops watching", () => {
		const intent = createChatIntent();
		const root = shadowRoot();
		intent.watch(root);
		let calls = 0;
		intent.onIntent(() => {
			calls += 1;
		});
		intent.destroy();
		press(root, "pointerdown");
		expect(calls).toBe(0);
	});
});

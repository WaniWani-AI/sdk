import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { WaniwaniChat } from "../src/index";

const container = document.getElementById("react-root");
const api = document.documentElement.dataset.api;
if (container && api) {
	createRoot(container).render(
		createElement(WaniwaniChat, { token: "wwp_test", overrides: { api } }),
	);
}

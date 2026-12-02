import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { waniwani } from "@waniwani/kit/vite";
import { defineConfig } from "vite";

export default defineConfig({
	plugins: [waniwani(), react(), tailwindcss()],
	server: {
		forwardConsole: {
			unhandledErrors: true,
			logLevels: ["error"],
		},
	},
	resolve: {
		alias: {
			"@": new URL("./src", import.meta.url).pathname,
		},
	},
	build: {
		// A widget bundle carries react-dom and the MCP Apps bridge before the app
		// writes a line, around 300 kB, so Vite's 500 kB page default fires on
		// almost every widget. At 800 kB it still fires on one that has grown.
		chunkSizeWarningLimit: 800,
	},
});

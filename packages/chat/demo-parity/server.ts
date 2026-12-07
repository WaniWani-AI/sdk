// Side-by-side parity demo: embed.js (left) and <WaniwaniChat> (right) with
// the same composer + sidebar config, against a local mock of the chat API.
//
//   bun run build --cwd packages/chat   # once, for dist/
//   bun packages/chat/demo-parity/server.ts
//   open http://localhost:4400

import { resolve } from "node:path";

const PORT = Number(process.env.PORT ?? 4400);
const dist = resolve(import.meta.dir, "../dist");

const built = await Bun.build({
	entrypoints: [resolve(import.meta.dir, "react-entry.tsx")],
	target: "browser",
	minify: false,
	define: { "process.env.NODE_ENV": '"production"' },
});
if (!built.success) {
	console.error(built.logs);
	process.exit(1);
}
const reactJs = await built.outputs[0].text();

/** Last chat request per surface, for the proof panel. */
const chatRequests: Record<string, unknown> = {};

// Shared by both pages: same markup, same CSS. Only the mount differs.
const PAGE_CSS = `
:root {
  --ww-primary: #2a2e60;
  --ww-font: "DM Sans", sans-serif;
}
.hero-composer {
  --ww-composer-radius: 18px;
  --ww-composer-send-bg: #ffb929;
}
* { box-sizing: border-box; }
body { margin: 0; font-family: "DM Sans", sans-serif; color: #1c1f3f; background: #fff; }
header { display: flex; align-items: center; justify-content: space-between; padding: 18px 32px; border-bottom: 1px solid #e6e8f0; }
.logo { font-weight: 700; font-size: 20px; color: #2a2e60; }
nav a { margin-left: 22px; color: #2a2e60; text-decoration: none; font-size: 14px; }
.hero { background: #f3f5fb; padding: 56px 32px 64px; text-align: center; }
.hero h1 { font-size: 34px; margin: 0 0 10px; color: #2a2e60; }
.hero p { margin: 0 auto 28px; max-width: 520px; color: #4a4f72; line-height: 1.5; }
#composer-slot { max-width: 560px; margin: 0 auto; text-align: left; }
.cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; padding: 40px 32px; }
.card { border: 1px solid #e6e8f0; border-radius: 12px; padding: 18px; font-size: 14px; color: #4a4f72; }
.card b { display: block; color: #2a2e60; margin-bottom: 6px; }
`;

function page(title: string, mount: string, head = ""): string {
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;700&display=swap" rel="stylesheet" />
${head}
<style>${PAGE_CSS}</style>
</head>
<body>
<header><span class="logo">HealthPlans</span><nav><a href="#">Medicare</a><a href="#">ACA plans</a><a href="#">Dental</a><a href="#">Contact</a></nav></header>
<section class="hero">
  <h1>Find the right health plan</h1>
  <p>Ask a licensed-agent assistant about coverage, subsidies and enrollment dates.</p>
  ${mount}
</section>
<section class="cards">
  <div class="card"><b>Medicare</b>Compare Advantage, Supplement and Part D plans.</div>
  <div class="card"><b>ACA marketplace</b>See if you qualify for a premium tax credit.</div>
  <div class="card"><b>Dental &amp; vision</b>Add-on coverage for the whole family.</div>
</section>
</body>
</html>`;
}

const scriptPage = (layout: string) => page(
	"Script",
	`<div id="composer-slot"><div class="hero-composer" data-waniwani-embed></div></div>
<script
  src="/embed.js"
  data-token="wwp_demo"
  data-channel-id="chan_demo"
  data-api="http://localhost:${PORT}/api/mcp/chat"
  data-mode="composer"
  data-panel-layout="${layout}"
  data-theme="light"
  data-composer-variant="outline"
  data-send-icon="right"
  data-disable-page-view
  defer
></script>
<script>
  // Stand-in for amplitude.getDeviceId(), set once the embed has loaded.
  window.addEventListener("load", () => WaniWani.chat.setVisitorId("amp-device-123"));
</script>`,
);

const reactPage = page(
	"React",
	`<div id="composer-slot"></div><script type="module" src="/react.js"></script>`,
	`<link rel="stylesheet" href="/styles.css" />`,
);

const indexPage = (layout: string) => `<!doctype html>
<html><head><meta charset="utf-8" /><title>Script vs React</title>
<style>
body { margin: 0; font-family: system-ui, sans-serif; background: #111; color: #eee; }
.row { display: flex; gap: 8px; padding: 8px; }
.col { flex: 1; }
.label { font-size: 13px; padding: 6px 2px; }
iframe { width: 100%; height: 820px; border: 0; background: #fff; border-radius: 6px; }
</style></head>
<body><div class="row">
<div class="col"><div class="label">Script: embed.js</div><iframe id="script" src="/script.html?layout=${layout}"></iframe></div>
<div class="col"><div class="label">React: &lt;WaniwaniChat&gt;</div><iframe id="react" src="/react.html?layout=${layout}"></iframe></div>
</div></body></html>`;

const CONFIG = {
	success: true,
	data: {
		title: "Coverage advisor",
		welcomeMessage: "Hi, I can help you compare health plans.",
		placeholder: "Ask about health plans, subsidies, Medicare…",
		suggestions: [
			"Compare ACA plans",
			"Am I eligible for a subsidy?",
			"What does Medicare cover?",
		],
		source: "demo",
		channelId: "chan_demo",
	},
};

function answerStream(question: string): Response {
	const text = `Here is how plans compare for "${question}". **Bronze** plans have the lowest premium and the highest deductible. **Silver** plans unlock cost-sharing reductions if you qualify. **Gold** plans cost more per month but less when you see a doctor.`;
	const words = text.split(/(?<= )/);
	const encoder = new TextEncoder();
	const send = (c: ReadableStreamDefaultController, chunk: unknown) =>
		c.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
	const stream = new ReadableStream({
		async start(c) {
			send(c, { type: "start", messageId: crypto.randomUUID() });
			send(c, { type: "text-start", id: "t1" });
			for (const delta of words) {
				send(c, { type: "text-delta", id: "t1", delta });
				await Bun.sleep(25);
			}
			send(c, { type: "text-end", id: "t1" });
			send(c, { type: "finish" });
			c.enqueue(encoder.encode("data: [DONE]\n\n"));
			c.close();
		},
	});
	return new Response(stream, {
		headers: {
			"Content-Type": "text/event-stream",
			"Cache-Control": "no-cache",
			"x-vercel-ai-ui-message-stream": "v1",
		},
	});
}

Bun.serve({
	port: PORT,
	async fetch(req) {
		const url = new URL(req.url);
		const html = (body: string) =>
			new Response(body, { headers: { "Content-Type": "text/html" } });
		const layout =
			url.searchParams.get("layout") === "modal" ? "modal" : "sidebar";
		switch (url.pathname) {
			case "/":
				return html(indexPage(layout));
			case "/script.html":
				return html(scriptPage(layout));
			case "/react.html":
				return html(reactPage);
			case "/react.js":
				return new Response(reactJs, {
					headers: { "Content-Type": "text/javascript" },
				});
			case "/embed.js":
			case "/embed-markdown.js":
			case "/styles.css":
				return new Response(Bun.file(resolve(dist, url.pathname.slice(1))));
			case "/__requests":
				return Response.json(chatRequests);
			case "/api/mcp/chat/config":
				return Response.json(CONFIG);
			case "/api/mcp/chat/tools":
				return Response.json({ tools: [] });
			case "/api/mcp/chat": {
				const body = (await req.json()) as {
					mode?: string;
					messages?: { parts?: { type: string; text?: string }[] }[];
				};
				const surface =
					new URL(req.headers.get("referer") ?? url.href).pathname ===
					"/react.html"
						? "react"
						: "script";
				chatRequests[surface] = body;
				const last = body.messages?.at(-1)?.parts?.find((p) => p.type === "text");
				return answerStream(last?.text ?? "your question");
			}
			default:
				return Response.json({});
		}
	},
});

console.log(`Parity demo on http://localhost:${PORT}`);

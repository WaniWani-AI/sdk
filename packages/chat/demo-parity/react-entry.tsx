import { createRoot } from "react-dom/client";
import { type ChatHandle, WaniwaniChat } from "../dist/index.js";

const API = `${location.origin}/api/mcp/chat`;
const layout =
	new URLSearchParams(location.search).get("layout") === "modal"
		? "modal"
		: "sidebar";

// Stand-in for `amplitude.getDeviceId()`.
const getDeviceId = () => "amp-device-123";

function App() {
	return (
		<div className="hero-composer">
			<WaniwaniChat
				ref={(handle: ChatHandle | null) => {
					(window as unknown as { chat?: ChatHandle | null }).chat = handle;
				}}
				token="wwp_demo"
				channelId="chan_demo"
				visitorId={getDeviceId}
				overrides={{
					api: API,
					mode: "composer",
					panelLayout: layout,
					appearance: { theme: "light" },
					composer: { variant: "outline" },
					sendIcon: "right",
					disablePageView: true,
				}}
			/>
		</div>
	);
}

const slot = document.getElementById("composer-slot");
if (slot) {
	createRoot(slot).render(<App />);
}

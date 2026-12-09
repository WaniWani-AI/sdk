import { useCallback } from "react";
import { host, type SendFollowUpMessageOptions } from "./shared.js";

export function useSendFollowUpMessage() {
	return useCallback(
		(prompt: string, options?: SendFollowUpMessageOptions) =>
			host().sendFollowUpMessage(prompt, options),
		[],
	);
}

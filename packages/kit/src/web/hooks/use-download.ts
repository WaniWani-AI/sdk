import { useCallback } from "react";
import type { Host } from "../host.js";
import { type DownloadParams, type DownloadResult, host } from "./shared.js";

export function useDownload() {
	const download = useCallback(
		(params: DownloadParams) =>
			host().download(params as Parameters<Host["download"]>[0]) as Promise<DownloadResult>,
		[],
	);
	return { download };
}

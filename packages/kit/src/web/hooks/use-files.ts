import type { FileMetadata } from "../host.js";
import { host, type UploadFileOptions } from "./shared.js";

export function useFiles() {
	const current = host();
	return {
		upload: current.uploadFile as (
			file: File,
			options?: UploadFileOptions,
		) => Promise<FileMetadata>,
		getDownloadUrl: current.getFileDownloadUrl as (
			file: FileMetadata,
		) => Promise<{ downloadUrl: string }>,
		selectFiles: current.selectFiles,
	};
}

import { useRef, useState } from "react";
import { type CallToolArgs, type CallToolResponse, host } from "./shared.js";

type IsArgsOptional<T> = [T] extends [null]
	? true
	: {
				[K in keyof T]-?: Record<string, never> extends Pick<T, K> ? never : K;
			}[keyof T] extends never
		? true
		: false;

export type SideEffects<Args, Response> = {
	onSuccess?: (data: Response, args: Args) => void;
	onError?: (error: unknown, args: Args) => void;
	onSettled?: (data: Response | undefined, error: unknown | undefined, args: Args) => void;
};

export type CallToolFn<Args, Response> =
	IsArgsOptional<Args> extends true
		? {
				(): void;
				(sideEffects: SideEffects<Args, Response>): void;
				(args: Args): void;
				(args: Args, sideEffects: SideEffects<Args, Response>): void;
			}
		: {
				(args: Args): void;
				(args: Args, sideEffects: SideEffects<Args, Response>): void;
			};

export type CallToolAsyncFn<Args, Response> =
	IsArgsOptional<Args> extends true
		? { (): Promise<Response>; (args: Args): Promise<Response> }
		: (args: Args) => Promise<Response>;

type CallState<Data> =
	| {
			status: "idle";
			isIdle: true;
			isPending: false;
			isSuccess: false;
			isError: false;
			data: undefined;
			error: undefined;
	  }
	| {
			status: "pending";
			isIdle: false;
			isPending: true;
			isSuccess: false;
			isError: false;
			data: undefined;
			error: undefined;
	  }
	| {
			status: "success";
			isIdle: false;
			isPending: false;
			isSuccess: true;
			isError: false;
			data: Data;
			error: undefined;
	  }
	| {
			status: "error";
			isIdle: false;
			isPending: false;
			isSuccess: false;
			isError: true;
			data: undefined;
			error: unknown;
	  };

/**
 * Call one of the server's tools from the widget. If the same hook calls again
 * before the first call answers, only the newer answer reaches the state; each
 * call's own callbacks still fire.
 */
export function useCallTool<
	Args extends CallToolArgs = null,
	Response extends Partial<Pick<CallToolResponse, "structuredContent" | "meta">> = Record<
		string,
		never
	>,
>(name: string) {
	type Data = CallToolResponse & Response;
	const [state, setState] = useState<{ status: string; data: unknown; error: unknown }>({
		status: "idle",
		data: undefined,
		error: undefined,
	});
	const latest = useRef(0);

	const execute = async (args: Args | null): Promise<Data> => {
		const id = ++latest.current;
		setState({ status: "pending", data: undefined, error: undefined });
		try {
			const data = (await host().callTool(name, args)) as Data;
			if (id === latest.current) setState({ status: "success", data, error: undefined });
			return data;
		} catch (error) {
			if (id === latest.current) setState({ status: "error", data: undefined, error });
			throw error;
		}
	};

	const callToolAsync = ((args?: Args) =>
		execute(args === undefined ? null : args)) as CallToolAsyncFn<Args, Data>;

	const callTool = ((first?: unknown, sideEffects?: SideEffects<Args, Data>) => {
		let args: Args | null;
		let effects = sideEffects;
		if (
			first &&
			typeof first === "object" &&
			("onSuccess" in first || "onError" in first || "onSettled" in first)
		) {
			args = null;
			effects = first as SideEffects<Args, Data>;
		} else {
			args = (first === undefined ? null : first) as Args | null;
		}
		execute(args)
			.then((data) => {
				effects?.onSuccess?.(data, args as Args);
				effects?.onSettled?.(data, undefined, args as Args);
			})
			.catch((error) => {
				effects?.onError?.(error, args as Args);
				effects?.onSettled?.(undefined, error, args as Args);
			});
	}) as CallToolFn<Args, Data>;

	const { status } = state;
	return {
		status,
		data: state.data,
		error: state.error,
		isIdle: status === "idle",
		isPending: status === "pending",
		isSuccess: status === "success",
		isError: status === "error",
		callTool,
		callToolAsync,
	} as CallState<Data> & {
		callTool: CallToolFn<Args, Data>;
		callToolAsync: CallToolAsyncFn<Args, Data>;
	};
}

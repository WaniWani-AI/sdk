"use client";

import type { ModelContextUpdate } from "@waniwani/core/shared/model-context";
import type { ChatStatus, ReasoningUIPart, ToolUIPart, UIMessage } from "ai";
import {
	ClockIcon,
	GlobeIcon,
	type LucideIcon,
	WrenchIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import type { AvatarIntro, ShowToolCalls, WelcomeConfig } from "../@types";
import {
	AttachedDocuments,
	Attachments,
	readAttachedDocuments,
} from "../ai-elements/attachments";
import {
	ChainOfThought,
	ChainOfThoughtContent,
	ChainOfThoughtHeader,
	ChainOfThoughtReasoning,
	ChainOfThoughtStep,
} from "../ai-elements/chain-of-thought";
import {
	Message,
	MessageContent,
	MessageResponse,
} from "../ai-elements/message";
import {
	Reasoning,
	ReasoningContent,
	ReasoningTrigger,
} from "../ai-elements/reasoning";
import {
	resolveWidgetAutoHeight,
	resolveWidgetResourceUri,
	Tool,
	ToolContent,
	type ToolDefinitionsMap,
	ToolHeader,
	ToolIndicator,
	ToolInput,
	ToolOutput,
} from "../ai-elements/tool";
import {
	hasVisibleParts,
	shouldShowWorkingIndicator,
	WorkingIndicator,
} from "../ai-elements/working-indicator";
import { useWidgetEvents } from "../embed/widget-events-context";
import { useTranslation } from "../i18n";
import { applyLinkTracking, type LinkTracking } from "../lib/link-tracking";
import { cn } from "../lib/utils";
import { PARTS } from "../parts";
import { Avatar } from "./avatar";
import type { McpAppDisplayMode } from "./mcp-app-frame";
import { McpAppFrame } from "./mcp-app-frame";
import { WelcomeScreen } from "./welcome-screen";
import { WidgetErrorBoundary } from "./widget-error-boundary";

/** Converts `get_price_estimate` or `compare-prices` → `Get price estimate` / `Compare prices` */
function formatToolName(name: string | undefined): string {
	if (!name) {
		return "Tool";
	}

	return name.replace(/[-_]/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/** The channel's text for the tool, else the tool's title, else its name in words. */
export function toolLabel(
	part: { toolName?: string; title?: string },
	labels: Record<string, string> | undefined,
): string {
	const custom = part.toolName ? labels?.[part.toolName]?.trim() : undefined;
	return custom || part.title || formatToolName(part.toolName);
}

/** Picks a timeline icon for a tool step: a globe for search-like tools, a
 * wrench for everything else. */
function pickStepIcon(name: string | undefined): LucideIcon {
	return name && /search|find|lookup|query|web|browse|google/i.test(name)
		? GlobeIcon
		: WrenchIcon;
}

export interface FullscreenWidget {
	toolCallId: string;
	resourceUri: string;
	toolInput: Record<string, unknown>;
	toolResult: {
		content?: Array<{ type: string; text?: string }>;
		structuredContent?: Record<string, unknown>;
		_meta?: Record<string, unknown>;
	};
	autoHeight: boolean;
}

interface MessageListProps {
	messages: UIMessage[];
	status: ChatStatus;
	welcomeMessage?: string;
	/** Rich welcome screen config. Takes precedence over `welcomeMessage`. */
	welcome?: WelcomeConfig;
	/** Called when a welcome screen suggestion card is clicked. */
	onSuggestionSelect?: (suggestion: string) => void;
	welcomeVariant?: "cards" | "pills";
	/** Whether the list is on screen; the welcome holds `data-appeared` until it is. */
	welcomeAppeared?: boolean;
	/** Avatar image shown left of each assistant text bubble. */
	messageAvatar?: string;
	/** Intro animation for the welcome screen's avatar slot. */
	welcomeAvatarIntro?: AvatarIntro;
	resourceEndpoint?: string;
	/** Sandbox proxy page URL for widget frames. See `ChatEmbedMcpConfig.sandboxUrl`. */
	sandboxUrl?: string;
	/** When true, widgets cannot call tools or send messages. */
	readOnly?: boolean;
	chatSessionId?: string;
	isDark?: boolean;
	onFollowUp?: (message: {
		role: string;
		content: Array<{ type: string; text?: string }>;
		modelContext?: ModelContextUpdate;
	}) => void;
	onCallTool?: (params: {
		name: string;
		arguments: Record<string, unknown>;
	}) => Promise<{
		content?: Array<{ type: string; text?: string }>;
		structuredContent?: Record<string, unknown>;
		_meta?: Record<string, unknown>;
	}>;
	onWidgetDisplayModeChange?: (
		mode: McpAppDisplayMode,
		widget: FullscreenWidget,
	) => void;
	/** When set, only the matching widget is shown (fullscreen mode). The iframe stays mounted. */
	fullscreenToolCallId?: string | null;
	/** When true, show _meta in tool call inputs and outputs. */
	debug?: boolean;
	/**
	 * How tool-call activity renders. With 2+ tool calls they group into one
	 * collapsible chain of thought (reasoning folds in at the top); a single
	 * tool renders on its own. `true` (default) makes each step expandable to
	 * its request/response JSON, `"titles-only"` shows step labels only,
	 * `false` hides the chain and the reasoning trace (the working indicator
	 * covers the running state instead). MCP App widgets attached to a tool
	 * call are always rendered regardless of this flag.
	 */
	showToolCalls?: ShowToolCalls;
	/** Text shown for a tool call, keyed by tool name. */
	toolLabels?: Record<string, string>;
	/** Query parameters added to the links an MCP App widget opens. */
	linkTracking?: LinkTracking;
	/**
	 * Cached tool catalog keyed by tool name. Drives spec-canonical widget
	 * resolution: if a tool's definition `_meta` carries a widget resource
	 * URI, the widget renders regardless of whether the server echoed it
	 * on the tool call result. Populated by `useChatEngine` from
	 * `GET /api/waniwani/tools`.
	 */
	toolDefinitions?: ToolDefinitionsMap;
	/** Per-slot class overrides forwarded to Message/MessageContent. */
	messageClassNames?: {
		message?: string;
		userBubble?: string;
		assistantBubble?: string;
	};
	/** Rendered after the last assistant message once the turn has settled. */
	trailing?: ReactNode;
	/** `false` drops Streamdown's copy and download toolbar above tables. */
	showTableToolbar?: boolean;
}

const TABLE_TOOLBAR_OFF = { table: false } as const;

export function MessageList({
	messages,
	status,
	welcomeMessage,
	welcome,
	onSuggestionSelect,
	welcomeVariant,
	welcomeAppeared,
	messageAvatar,
	welcomeAvatarIntro,
	resourceEndpoint,
	sandboxUrl,
	readOnly,
	chatSessionId,
	isDark,
	onFollowUp,
	onCallTool,
	onWidgetDisplayModeChange,
	fullscreenToolCallId,
	debug,
	showToolCalls = true,
	toolLabels,
	linkTracking,
	toolDefinitions,
	messageClassNames,
	trailing,
	showTableToolbar = true,
}: MessageListProps) {
	const { t } = useTranslation();
	const widgetEvents = useWidgetEvents();
	const lastMessage = messages[messages.length - 1];
	const hasMessages = messages.length > 0;

	const isFullscreenActive = fullscreenToolCallId != null;

	// A widget button opens its link through the frame (`ui/open-link`), so the
	// click never reaches the scroller's anchor listener. It gets the same
	// treatment here: the channel's link tracking parameters, then `link.clicked`
	// with the address that opens.
	const openWidgetLink = (url: string) => {
		const href = linkTracking
			? applyLinkTracking({
					href: url,
					pageUrl: window.location.href,
					linkTracking,
				})
			: url;
		widgetEvents.emit({ name: "link.clicked", properties: { url: href } });
		window.open(href, "_blank", "noopener,noreferrer");
	};
	const welcomeBubble = (
		<MessageContent>
			<MessageResponse>{welcomeMessage}</MessageResponse>
		</MessageContent>
	);
	const showWorking =
		!isFullscreenActive &&
		shouldShowWorkingIndicator(messages, status, {
			ignoreToolParts: showToolCalls === false,
			ignoreReasoningParts: showToolCalls === false,
		});

	return (
		<>
			{!isFullscreenActive &&
				(!hasMessages && welcome ? (
					<WelcomeScreen
						{...welcome}
						variant={welcomeVariant}
						appeared={welcomeAppeared}
						avatarIntro={welcomeAvatarIntro}
						onSuggestionSelect={onSuggestionSelect}
					/>
				) : (
					welcomeMessage && (
						<Message from="assistant">
							{messageAvatar ? (
								<BubbleRow avatar={messageAvatar}>{welcomeBubble}</BubbleRow>
							) : (
								welcomeBubble
							)}
						</Message>
					)
				))}
			{messages.map((message) => {
				const textParts = message.parts.filter((p) => p.type === "text");
				const reasoningParts = message.parts.filter(
					(p): p is ReasoningUIPart => p.type === "reasoning",
				);
				const fileParts = message.parts.filter((p) => p.type === "file");
				// Uploaded documents never enter `parts`, so the turn reads them off
				// the metadata the composer attached when it sent the message.
				const attachedDocuments = readAttachedDocuments(message.metadata);
				const toolParts = message.parts.filter(
					(
						p,
					): p is typeof p & {
						toolCallId: string;
						toolName: string;
						state: ToolUIPart["state"];
						input: unknown;
						title?: string;
					} => "toolCallId" in p,
				);
				// Reasoning + tool parts in document order, so a `think → tool →
				// think → tool` trace renders chronologically in the chain (not
				// all reasoning first, then all tools).
				const activityParts = message.parts.filter(
					(p): p is ReasoningUIPart | (typeof toolParts)[number] =>
						p.type === "reasoning" || "toolCallId" in p,
				);
				const isLastAssistant =
					message === lastMessage && message.role === "assistant";
				const hasTextContent = textParts.length > 0;
				const containsFullscreenTool = isFullscreenActive
					? toolParts.some((p) => p.toolCallId === fullscreenToolCallId)
					: false;
				// The collapsible chain kicks in once there are 2+ activity items
				// (reasoning + tool calls, in any combination): two tools, a
				// reasoning step plus a tool, or even two reasoning steps. A single
				// activity item (a lone tool, or a single reasoning row) renders on
				// its own — a one-item chain would just duplicate it under a header.
				const showChain =
					showToolCalls !== false &&
					!containsFullscreenTool &&
					activityParts.length >= 2;

				// Hide messages that don't contain the fullscreen widget
				if (isFullscreenActive && !containsFullscreenTool) {
					return <div key={message.id} style={{ display: "none" }} />;
				}

				// Skip rendering an empty <Message> wrapper for an assistant
				// message that has only invisible parts (e.g. step-start, which
				// the AI SDK seeds before the first tool/text/reasoning chunk).
				// Otherwise an empty bubble briefly appears on top of the
				// WorkingIndicator before the real content lands.
				if (message.role === "assistant" && !hasVisibleParts(message)) {
					return <div key={message.id} style={{ display: "none" }} />;
				}

				// With tool calls fully hidden, an assistant message whose only
				// visible parts are widget-less tool calls (or reasoning, which
				// hidden mode also suppresses) renders nothing — collapse it so
				// it doesn't occupy a gap slot in the message column (and so the
				// WorkingIndicator stays flush while running).
				if (
					showToolCalls === false &&
					message.role === "assistant" &&
					!hasTextContent &&
					fileParts.length === 0 &&
					toolParts.every((p) => {
						const output = "output" in p ? p.output : undefined;
						return (
							output === undefined ||
							!resourceEndpoint ||
							!resolveWidgetResourceUri(p.toolName, output, toolDefinitions)
						);
					})
				) {
					return <div key={message.id} style={{ display: "none" }} />;
				}

				return (
					<Message
						from={message.role}
						streaming={isLastAssistant && status === "streaming"}
						key={message.id}
						className={messageClassNames?.message}
					>
						{/* Reasoning trace. Folded into the chain when one is shown
						    (2+ tools); rendered on its own otherwise. Suppressed
						    entirely in `hidden` mode (only "On it…" shows). */}
						{showToolCalls !== false &&
							!containsFullscreenTool &&
							!showChain &&
							reasoningParts.map((part, i) => (
								<Reasoning
									key={`reasoning-${message.id}-${i}`}
									isStreaming={part.state === "streaming"}
								>
									<ReasoningTrigger />
									<ReasoningContent>{part.text}</ReasoningContent>
								</Reasoning>
							))}
						{/* 2+ tool calls → one collapsible chain of thought. The
						    reasoning trace folds in at the top, then each tool is a
						    timeline step. `full` makes steps expand to their
						    request/response JSON; `titles-only` shows label-only steps. */}
						{showChain &&
							(() => {
								// The active step drives the collapsed chain's single-line
								// ticker: it's the last activity part (the one the model is
								// on), mapped to a timeline icon + label. Reasoning reads as
								// "Thinking…"; a tool reads as its humanized name.
								const last = activityParts[activityParts.length - 1];
								const activeStep =
									last.type === "reasoning"
										? { icon: ClockIcon, label: t.reasoning.thinking }
										: {
												icon: pickStepIcon(last.toolName),
												label: toolLabel(last, toolLabels),
											};
								return (
									<ChainOfThought
										// Drive the header off the whole turn streaming (stable),
										// not per-step running (which blips false between steps and
										// makes the label flicker / settle early).
										isWorking={
											isLastAssistant &&
											(status === "streaming" || status === "submitted")
										}
										activeStep={activeStep}
									>
										<ChainOfThoughtHeader
											workingLabel={t.chainOfThought.working}
											label={t.chainOfThought.done}
										/>
										<ChainOfThoughtContent>
											{activityParts.map((part, i) => {
												const isLast = i === activityParts.length - 1;
												if (part.type === "reasoning") {
													return (
														<ChainOfThoughtReasoning
															key={`reasoning-${message.id}-${i}`}
															isStreaming={part.state === "streaming"}
															isLast={isLast}
														>
															{part.text}
														</ChainOfThoughtReasoning>
													);
												}
												const title = toolLabel(part, toolLabels);
												const icon = pickStepIcon(part.toolName);
												if (showToolCalls === "titles-only") {
													return (
														<ChainOfThoughtStep
															key={part.toolCallId}
															icon={icon}
															title={title}
															state={part.state}
															isLast={isLast}
														/>
													);
												}
												const output =
													"output" in part ? part.output : undefined;
												return (
													<ChainOfThoughtStep
														key={part.toolCallId}
														icon={icon}
														title={title}
														state={part.state}
														isLast={isLast}
													>
														<ToolInput input={part.input} debug={debug} />
														{output !== undefined && (
															<ToolOutput
																output={output}
																errorText={
																	"errorText" in part
																		? part.errorText
																		: undefined
																}
																debug={debug}
															/>
														)}
													</ChainOfThoughtStep>
												);
											})}
										</ChainOfThoughtContent>
									</ChainOfThought>
								);
							})()}
						{/* Lone tool with no reasoning → render it directly (no chain
						    wrapper, which would just duplicate the one step under a
						    header). With reasoning present, the chain above handles it. */}
						{showToolCalls !== false &&
							!containsFullscreenTool &&
							!showChain &&
							toolParts.length === 1 &&
							(() => {
								const part = toolParts[0];
								const title = toolLabel(part, toolLabels);
								if (showToolCalls === "titles-only") {
									return <ToolIndicator title={title} state={part.state} />;
								}
								const output = "output" in part ? part.output : undefined;
								return (
									<Tool>
										<ToolHeader title={title} state={part.state} />
										<ToolContent>
											<ToolInput input={part.input} debug={debug} />
											{output !== undefined && (
												<ToolOutput
													output={output}
													errorText={
														"errorText" in part ? part.errorText : undefined
													}
													debug={debug}
												/>
											)}
										</ToolContent>
									</Tool>
								);
							})()}
						{toolParts.map((part) => {
							const output = "output" in part ? part.output : undefined;
							const resourceUri = resolveWidgetResourceUri(
								part.toolName,
								output,
								toolDefinitions,
							);
							const autoHeight = resolveWidgetAutoHeight(
								part.toolName,
								output,
								toolDefinitions,
							);
							const isFullscreen = part.toolCallId === fullscreenToolCallId;

							// This map only renders MCP App widgets now (the textual
							// tool display moved to the ChainOfThought above). A tool
							// call with no widget renders nothing here — returning an
							// empty wrapper would still occupy a gap slot in the
							// message's flex column.
							if (!(resourceUri && resourceEndpoint && output !== undefined)) {
								return null;
							}

							return (
								<div
									key={part.toolCallId}
									className={PARTS.widget}
									data-display-mode={isFullscreen ? "fullscreen" : "inline"}
									style={
										isFullscreen
											? {
													position: "absolute" as const,
													inset: 0,
													zIndex: 10,
													display: "flex",
													flexDirection: "column" as const,
													overflow: "hidden",
													background: "var(--ww-color-background)",
												}
											: undefined
									}
								>
									{/* Textual tool display now lives in the grouped
									    ChainOfThought above; this map only renders the
									    MCP App widget (iframe) for tool calls that carry one. */}
									{resourceUri && resourceEndpoint && output !== undefined && (
										<WidgetErrorBoundary>
											<McpAppFrame
												isFullscreen={isFullscreen}
												resourceUri={resourceUri}
												toolInput={
													(part.input as Record<string, unknown>) ?? {}
												}
												toolResult={{
													content: (output as Record<string, unknown>)
														.content as
														| Array<{
																type: string;
																text?: string;
														  }>
														| undefined,
													structuredContent: (output as Record<string, unknown>)
														.structuredContent as
														| Record<string, unknown>
														| undefined,
													_meta: (output as Record<string, unknown>)._meta as
														| Record<string, unknown>
														| undefined,
												}}
												resourceEndpoint={resourceEndpoint}
												sandboxUrl={sandboxUrl}
												readOnly={readOnly}
												chatSessionId={chatSessionId}
												isDark={isDark}
												autoHeight={autoHeight}
												toolDefinitions={toolDefinitions}
												onFollowUp={onFollowUp}
												onCallTool={onCallTool}
												onOpenLink={openWidgetLink}
												onDisplayModeChange={
													onWidgetDisplayModeChange
														? (mode) =>
																onWidgetDisplayModeChange(mode, {
																	toolCallId: part.toolCallId,
																	resourceUri,
																	toolInput:
																		(part.input as Record<string, unknown>) ??
																		{},
																	toolResult: {
																		content: (output as Record<string, unknown>)
																			.content as
																			| Array<{
																					type: string;
																					text?: string;
																			  }>
																			| undefined,
																		structuredContent: (
																			output as Record<string, unknown>
																		).structuredContent as
																			| Record<string, unknown>
																			| undefined,
																		_meta: (output as Record<string, unknown>)
																			._meta as
																			| Record<string, unknown>
																			| undefined,
																	},
																	autoHeight,
																})
														: undefined
												}
											/>
										</WidgetErrorBoundary>
									)}
								</div>
							);
						})}
						{!containsFullscreenTool && attachedDocuments.length > 0 && (
							<AttachedDocuments documents={attachedDocuments} />
						)}
						{!containsFullscreenTool && (
							<BubbleRow
								avatar={
									message.role === "assistant" && hasTextContent
										? messageAvatar
										: undefined
								}
							>
								<MessageContent
									className={cn(
										message.role === "user"
											? messageClassNames?.userBubble
											: messageClassNames?.assistantBubble,
									)}
								>
									{fileParts.length > 0 && <Attachments files={fileParts} />}
									{hasTextContent
										? textParts.map((part, i) => {
												const isStreamingPart =
													isLastAssistant &&
													status === "streaming" &&
													i === textParts.length - 1;
												return (
													<MessageResponse
														key={`${message.id}-${i}`}
														isStreaming={isStreamingPart}
														controls={
															showTableToolbar ? undefined : TABLE_TOOLBAR_OFF
														}
													>
														{part.type === "text" ? part.text : ""}
													</MessageResponse>
												);
											})
										: null}
								</MessageContent>
							</BubbleRow>
						)}
					</Message>
				);
			})}
			{showWorking && <WorkingIndicator />}
			{trailing &&
				!isFullscreenActive &&
				lastMessage?.role === "assistant" &&
				status === "ready" &&
				trailing}
		</>
	);
}

function BubbleRow({
	avatar,
	children,
}: {
	avatar?: string;
	children: React.ReactNode;
}) {
	if (!avatar) {
		return <div>{children}</div>;
	}
	return (
		<div className="ww:flex ww:items-start ww:gap-2">
			<Avatar src={avatar} slot="message" />
			{children}
		</div>
	);
}

import type {
	ExtensionAPI,
	TranscriptBlock,
	TranscriptPresentation,
} from "@oh-my-pi/pi-coding-agent";
import { lookup } from "@oh-my-pi/pi-coding-agent/config/registry";
import { findScopedSettings } from "@oh-my-pi/pi-coding-agent/config/settings";
import {
	DISPLAY_CONFIG_PATH,
	loadDisplayConfig,
	normalizeDisplayConfig,
	saveDisplayConfig,
	type DisplayConfig,
} from "./display-config.ts";
import { enhanceMarkdown } from "./markdown.ts";
import { toolCallSummary } from "./summary.ts";

type Span = { t: string; s?: string };

const PRESERVE_NATIVE = new Set(["edit", "write", "apply_patch", "task", "Agent", "Agents"]);

function textFromResult(block: Extract<TranscriptBlock, { type: "toolCall" }>): {
	text: string;
	hasNonText: boolean;
} {
	const content = block.result?.content ?? [];
	const parts: string[] = [];
	let hasNonText = false;
	for (const item of content) {
		if (!item || typeof item !== "object") continue;
		const candidate = item as { type?: unknown; text?: unknown };
		if (candidate.type !== "text") {
			hasNonText = true;
			continue;
		}
		if (typeof candidate.text === "string") parts.push(candidate.text);
	}
	return { text: parts.join("\n"), hasNonText };
}

export function presentTranscriptBlock(
	block: TranscriptBlock,
	config: DisplayConfig,
): TranscriptPresentation {
	if (config.mode === "off" || block.type !== "toolCall") return undefined;
	if (PRESERVE_NATIVE.has(block.toolName) || config.excludeRenderers.includes(block.toolName)) {
		return undefined;
	}

	const { text, hasNonText } = textFromResult(block);
	if (hasNonText) return undefined;

	const summary = toolCallSummary(block.toolName, block.args, {
		variant: "default",
		inputClip: config.inputClip,
	});
	const pending = !block.result || block.isPartial;
	const failed = block.isError;
	const icon = pending ? "●" : failed ? "✗" : "✓";
	const iconTone = failed ? "error" : pending ? "muted" : "success";
	const label: Span[] = [
		{ t: icon, s: iconTone },
		{ t: " " },
		{ t: summary.main, s: "toolTitle strong" },
	];
	if (summary.detail) label.push({ t: summary.detail, s: "muted" });

	if (config.mode === "compact") return { compact: { label } };

	const lineCount = text ? text.split("\n").length : 0;
	const firstLine = text.split("\n")[0] || "Failed";
	const outcome = pending
		? "Pending…"
		: failed
			? firstLine
			: lineCount > 0
				? `${lineCount} ${lineCount === 1 ? "line" : "lines"} returned`
				: "Done";
	const rows: Span[][] = [
		[
			{ t: "   ↳ ", s: "muted" },
			{ t: outcome, s: failed ? "error" : "muted" },
			{ t: text ? " • ctrl+o to show more" : "", s: "dim" },
		],
	];
	return { compact: { label, rows } };
}

function enableExtensionRenderers(pi: ExtensionAPI): void {
	const settings = findScopedSettings() ?? pi.pi.settings;
	for (const id of [
		"extensionRenderers.transcriptPresenters",
		"extensionRenderers.assistantText",
	]) {
		const setting = lookup(id);
		if (setting && !setting.isConfigured(settings)) setting.override(settings, true);
	}
}

function statusText(config: DisplayConfig): string {
	const excluded = config.excludeRenderers.length
		? config.excludeRenderers.join(", ")
		: "none";
	return `Display mode: ${config.mode}; excluded: ${excluded}; markdown enhancements: ${
		config.markdownEnhancements ? "on" : "off"
	}; config: ${DISPLAY_CONFIG_PATH}`;
}

export default function transcriptUi(pi: ExtensionAPI): void {
	enableExtensionRenderers(pi);
	pi.on("session_start", () => {
		enableExtensionRenderers(pi);
	});
	let config = loadDisplayConfig();
	const seenTranscriptIds = new Set<string>();
	const seenMessageTimestamps = new Set<number>();

	pi.registerTranscriptPresenter(block => {
		seenTranscriptIds.add(block.id);
		return presentTranscriptBlock(block, config);
	});

	pi.registerAssistantTextRenderer(context => {
		seenMessageTimestamps.add(context.message.timestamp);
		if (!config.markdownEnhancements) return undefined;
		return enhanceMarkdown(context.text, {
			messageType: "assistant",
			isStreaming: context.streaming,
			availableWidth: Math.max(20, (process.stdout.columns || 120) - 2),
		});
	});

	pi.registerCommand("display", {
		description: "Configure transcript display modes and summaries",
		handler: async (args, ctx) => {
			const parts = args.trim().split(/\s+/).filter(Boolean);
			const action = (parts[0] ?? "status").toLowerCase();
			const value = parts[1]?.toLowerCase();
			let changed = false;

			if (action === "on" || action === "compact" || action === "off") {
				config = { ...config, mode: action };
				changed = true;
			} else if (action === "markdown" && (value === "on" || value === "off")) {
				config = { ...config, markdownEnhancements: value === "on" };
				changed = true;
			} else if (action === "exclude" && value) {
				config = normalizeDisplayConfig({
					...config,
					excludeRenderers: [...config.excludeRenderers, value],
				});
				changed = true;
			} else if (action === "include" && value) {
				config = normalizeDisplayConfig({
					...config,
					excludeRenderers: config.excludeRenderers.filter(name => name !== value),
				});
				changed = true;
			} else if (action === "status") {
				ctx.ui.notify(statusText(config), "info");
				return;
			} else {
				ctx.ui.notify(
					"Usage: /display [on|compact|off|status] | markdown on|off | exclude <tool> | include <tool>",
					"info",
				);
				return;
			}

			if (changed) {
				saveDisplayConfig(config);
				if (seenTranscriptIds.size > 0) {
					ctx.ui.refreshTranscript([...seenTranscriptIds]);
				}
				for (const timestamp of seenMessageTimestamps) {
					ctx.ui.rerenderMessage(timestamp);
				}
				ctx.ui.notify(statusText(config), "info");
			}
		},
	});
}

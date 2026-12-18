import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CodemodeOutputItem, CodemodeResult } from "@earendil-works/pi-codemode";

const DEFAULT_MAX_OUTPUT_TOKENS = 10_000;
const ESTIMATED_CHARS_PER_TOKEN = 4;

export type ScriptContentBlock =
	| { type: "text"; text: string }
	| { type: "image"; data: string; mimeType: string };

export interface FormattedScriptResult {
	content: ScriptContentBlock[];
	isError: boolean;
	spilledPath?: string;
}

function valueToText(value: unknown): string {
	if (typeof value === "string") return value;
	try {
		const json = JSON.stringify(value, (_key, item) => (typeof item === "bigint" ? item.toString() : item));
		return json ?? String(value);
	} catch {
		return String(value);
	}
}

function spillOutput(fullText: string): string {
	const dir = join(tmpdir(), "omp-allinone", "script-output");
	mkdirSync(dir, { recursive: true });
	const path = join(dir, `script-${Date.now()}-${randomUUID().slice(0, 8)}.txt`);
	writeFileSync(path, fullText, "utf8");
	return path;
}

export function truncateOutput(
	fullText: string,
	maxOutputTokens = DEFAULT_MAX_OUTPUT_TOKENS,
	writeFull: (text: string) => string = spillOutput,
): { text: string; spilledPath?: string } {
	const maxChars = Math.max(256, Math.floor(maxOutputTokens * ESTIMATED_CHARS_PER_TOKEN));
	if (fullText.length <= maxChars) return { text: fullText };
	const marker = "\n... output truncated ...\n";
	const keep = Math.max(32, Math.floor((maxChars - marker.length) / 2));
	const head = fullText.slice(0, keep);
	const tail = fullText.slice(-keep);
	const spilledPath = writeFull(fullText);
	return {
		text: `${head}${marker}Full output: ${spilledPath}\n${tail}`,
		spilledPath,
	};
}

function collectText(result: CodemodeResult): { text: string; images: Array<{ type: "image"; data: string; mimeType: string }> } {
	const normal: Array<{ type: "text"; text: string } | { type: "image"; data: string; mimeType: string }> = [];
	const consoleLines: string[] = [];
	const images: Array<{ type: "image"; data: string; mimeType: string }> = [];
	for (const item of result.output as readonly CodemodeOutputItem[]) {
		if (item.type === "image") {
			const block = { type: "image" as const, data: item.data, mimeType: item.mimeType };
			normal.push(block);
			images.push(block);
		} else if (item.console === true) {
			consoleLines.push(item.text);
		} else {
			normal.push({ type: "text", text: item.text });
		}
	}
	if (result.ok && result.value !== undefined) {
		normal.push({ type: "text", text: valueToText(result.value) });
	}

	const textItems = normal.filter((item): item is { type: "text"; text: string } => item.type === "text");
	let textIndex = 0;
	const lines: string[] = [];
	for (const item of normal) {
		if (item.type === "image") {
			lines.push(`[image ${item.mimeType}]`);
			continue;
		}
		textIndex++;
		if (textItems.length > 1) lines.push(`==> text ${textIndex}/${textItems.length} <==`);
		lines.push(item.text);
	}
	if (consoleLines.length > 0) {
		lines.push("<console_output>", ...consoleLines, "</console_output>");
	}
	return { text: lines.join("\n"), images };
}

export function formatScriptResult(
	result: CodemodeResult,
	durationMs: number,
	maxOutputTokens = DEFAULT_MAX_OUTPUT_TOKENS,
): FormattedScriptResult {
	const { text: body, images } = collectText(result);
	const status = result.ok ? "Script completed" : "Script failed";
	const sections = [`${status}\nWall time: ${(durationMs / 1000).toFixed(2)}s`];
	if (body) sections.push(`Output:\n${body}`);
	if (!result.ok) {
		const name = result.error.name ? `${result.error.name}: ` : "";
		sections.push(`Script error (${result.error.kind}): ${name}${result.error.message}`);
		if (result.error.stack) sections.push(result.error.stack);
	}
	const truncated = truncateOutput(sections.join("\n\n"), maxOutputTokens);
	const content: ScriptContentBlock[] = [{ type: "text", text: truncated.text }];
	for (const image of images) content.push(image);
	return {
		content,
		isError: !result.ok,
		...(truncated.spilledPath ? { spilledPath: truncated.spilledPath } : {}),
	};
}

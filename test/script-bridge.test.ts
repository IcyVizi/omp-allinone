import { describe, expect, test } from "bun:test";
import {
	buildNativeToolCode,
	normalizeNativeToolResult,
	normalizeToolValue,
} from "../src/script-sandbox/tool-bridge.ts";
import { formatScriptResult, truncateOutput } from "../src/script-sandbox/format.ts";

describe("native eval bridge", () => {
	test("chunks JSON payloads below OMP's column truncation limit", () => {
		const code = buildNativeToolCode("read", { path: "a.ts" });
		expect(code).toContain('const __name = "read";');
		expect(code).toContain("__allinoneToolResultChunk:");
		expect(code).toContain("__offset += 400");
	});

	test("reconstructs chunked text results", () => {
		const payload = JSON.stringify({ text: "hello world" });
		const chunks = payload.match(/.{1,400}/g)!.map((chunk, index) =>
			index === 0 ? `__allinoneToolResultChunk:0:${chunk}` : `__allinoneToolResultChunk:400:${chunk}`,
		);
		const result = normalizeNativeToolResult("read", {
			content: [{ type: "text", text: chunks.join("\n") }],
		});
		expect(result).toBe("hello world");
	});

	test("normalizes bash and MCP values", () => {
		const bash = normalizeToolValue("bash", {
			text: "ok",
			details: { exitCode: 0, durationMs: 1500 },
		});
		expect(bash).toMatchObject({ output: "ok", exit_code: 0, wall_time_seconds: 1.5 });

		const mcp = normalizeToolValue("mcp__demo__query", {
			text: "result",
			details: { structuredContent: { count: 2 } },
		});
		expect(mcp).toEqual({
			content: [{ type: "text", text: "result" }],
			isError: false,
			structuredContent: { count: 2 },
		});
	});
});

describe("script result formatting", () => {
	test("includes return value, console output, and images", () => {
		const formatted = formatScriptResult(
			{
				ok: true,
				value: { count: 2 },
				output: [
					{ type: "text", text: "first" },
					{ type: "text", text: "log line", console: true },
					{ type: "image", data: "AA==", mimeType: "image/png" },
				],
				calls: [],
				storeWrites: { set: {}, delete: [] },
			},
			1250,
		);
		expect(formatted.isError).toBe(false);
		const textBlock = formatted.content[0];
		if (textBlock.type !== "text") throw new Error("first block should be text");
		expect(textBlock.text).toContain("Script completed");
		expect(textBlock.text).toContain("first");
		expect(textBlock.text).toContain('{"count":2}');
		expect(textBlock.text).toContain("<console_output>\nlog line");
		expect(formatted.content.some(block => block.type === "image")).toBe(true);
	});

	test("preserves partial output and error details", () => {
		const formatted = formatScriptResult(
			{
				ok: false,
				error: { kind: "script", name: "Error", message: "boom" },
				output: [{ type: "text", text: "before failure" }],
				calls: [],
			},
			50,
		);
		expect(formatted.isError).toBe(true);
		const textBlock = formatted.content[0];
		if (textBlock.type !== "text") throw new Error("first block should be text");
		expect(textBlock.text).toContain("before failure");
		expect(textBlock.text).toContain("Script error (script): Error: boom");
	});

	test("truncates with head and tail while writing full output", () => {
		let saved = "";
		const output = truncateOutput("a".repeat(2000), 100, text => {
			saved = text;
			return "C:/tmp/full.txt";
		});
		expect(output.spilledPath).toBe("C:/tmp/full.txt");
		expect(output.text).toContain("Full output: C:/tmp/full.txt");
		expect(saved.length).toBe(2000);
	});
});

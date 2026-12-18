import { describe, expect, test } from "bun:test";
import { presentTranscriptBlock } from "../src/transcript-ui/index.ts";
import type { DisplayConfig } from "../src/transcript-ui/display-config.ts";

const config: DisplayConfig = {
	mode: "on",
	excludeRenderers: [],
	inputClip: 100,
	markdownEnhancements: true,
};

describe("transcript display presenter", () => {
	test("renders a compact summary row plus result summary", () => {
		const presentation = presentTranscriptBlock(
			{
				type: "toolCall",
				id: "call-1",
				toolName: "read",
				args: { path: "src/index.ts" },
				result: { content: [{ type: "text", text: "one\ntwo\nthree" }] },
				isError: false,
				isPartial: false,
			},
			config,
		);
		expect(presentation).toEqual({
			compact: {
				label: [
					{ t: "✓", s: "success" },
					{ t: " " },
					{ t: "Read src/index.ts", s: "toolTitle strong" },
				],
				rows: [
					[
						{ t: "   ↳ ", s: "muted" },
						{ t: "3 lines returned", s: "muted" },
						{ t: " • ctrl+o to show more", s: "dim" },
					],
				],
			},
		});
	});

	test("compact mode keeps a single line", () => {
		const presentation = presentTranscriptBlock(
			{
				type: "toolCall",
				id: "call-2",
				toolName: "grep",
				args: { pattern: "foo", path: "src" },
				result: { content: [{ type: "text", text: "match" }] },
				isError: false,
				isPartial: false,
			},
			{ ...config, mode: "compact" },
		);
		expect(presentation).toMatchObject({ compact: { label: expect.any(Array) } });
		expect((presentation as any).compact.rows).toBeUndefined();
	});

	test("off mode and native-preserved tools defer to OMP", () => {
		const edit = {
			type: "toolCall" as const,
			id: "call-3",
			toolName: "edit",
			args: {},
			result: { content: [{ type: "text" as const, text: "changed" }] },
			isError: false,
			isPartial: false,
		};
		expect(presentTranscriptBlock(edit, config)).toBeUndefined();
		expect(presentTranscriptBlock({ ...edit, toolName: "read" }, { ...config, mode: "off" })).toBeUndefined();
		expect(
			presentTranscriptBlock(
				{
					...edit,
					toolName: "read",
					result: { content: [{ type: "image", data: "AA==", mimeType: "image/png" }] },
				},
				config,
			),
		).toBeUndefined();
	});

	test("marks partial and failed calls", () => {
		const pending = presentTranscriptBlock(
			{ type: "toolCall", id: "call-4", toolName: "grep", args: { pattern: "x" }, isError: false, isPartial: true },
			config,
		) as any;
		expect(pending.compact.label[0]).toEqual({ t: "●", s: "muted" });
		expect(pending.compact.rows[0][1].t).toBe("Pending…");

		const failed = presentTranscriptBlock(
			{
				type: "toolCall",
				id: "call-5",
				toolName: "read",
				args: { path: "missing" },
				result: { content: [{ type: "text", text: "not found\ndetail" }] },
				isError: true,
				isPartial: false,
			},
			config,
		) as any;
		expect(failed.compact.label[0]).toEqual({ t: "✗", s: "error" });
		expect(failed.compact.rows[0][1]).toEqual({ t: "not found", s: "error" });
	});
});

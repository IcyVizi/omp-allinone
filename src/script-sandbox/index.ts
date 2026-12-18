import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { parseCodemodeSource } from "@earendil-works/pi-codemode";
import {
	buildDiscoveryGlobals,
	buildSandboxTools,
	buildToolCatalog,
} from "./catalog.ts";
import { formatScriptResult } from "./format.ts";
import { runCodemode } from "./runtime.ts";
import { ScriptStore } from "./store.ts";
import { buildNativeToolCode, normalizeNativeToolResult, type NativeToolResultLike } from "./tool-bridge.ts";

type EvalParams = {
	language: "js" | "py";
	runtime?: "bun" | "quickjs";
	code: string;
	title?: string;
	timeout?: number;
	reset?: boolean;
};

const TOOL_DESCRIPTION = [
	"Evaluate code or run a sandboxed tool-orchestration script.",
	'Use language "js" (runtime "bun", the default) or language "py" for an OMP native persistent eval cell.',
	'To run JavaScript in the isolated QuickJS sandbox, use language "js" with runtime "quickjs". The code is the body of an async function.',
	"In QuickJS mode, call session tools as await tools.<name>(args). Only return, text(), image(), and console output come back to you.",
	"Scripts have no fetch, process, require, filesystem, network, modules, or timers. Nested tool calls are real and go through OMP approval.",
	'Before writing a script, inspect interfaces with `return await api("read")`, `return await api("bash")`, or `return await api({ query: "search files" })`.',
	"Also available in QuickJS mode: ALL_TOOLS, searchTools(), describeTool(), describeNamespace(), store(key, value), load(key), exit(), and Promise.allSettled().",
	'Optional first line: // @options: {"max_output_tokens": 10000, "timeout_ms": 60000}',
].join("\n");

function isInteractive(ctx: ExtensionContext): boolean {
	return Boolean(ctx.hasUI && (ctx.mode === undefined || ctx.mode === "tui"));
}

export default function scriptSandbox(pi: ExtensionAPI): void {
	const store = new ScriptStore();

	const restore = (_event: unknown, ctx: ExtensionContext) => {
		store.restore(ctx);
	};
	for (const name of ["session_start", "session_switch", "session_tree", "session_compact"] as const) {
		(pi.on as any)(name, restore);
	}

	const z = pi.zod;
	const parameters = z.object({
		language: z.enum(["js", "py"]).describe("Code language: JavaScript or Python."),
		runtime: z
			.enum(["bun", "quickjs"])
			.optional()
			.describe('JavaScript runtime: "bun" for native eval (default), or "quickjs" for the isolated sandbox.'),
		code: z.string().describe("Native eval cell or async-function body for QuickJS runtime."),
		title: z.string().optional().describe("Short transcript label."),
		timeout: z.number().optional().describe("Native eval timeout in seconds."),
		reset: z.boolean().optional().describe("Reset the native js or py kernel before running."),
	});

	async function invokeNativeEval(
		params: Record<string, unknown>,
		signal: AbortSignal | undefined,
		onUpdate: ((partial: any) => void) | undefined,
		ctx: ExtensionContext,
	) {
		if (!ctx.invokeTool) {
			throw new Error("Native eval delegation is unavailable; restart OMP so the eval wrapper can bind.");
		}
		return ctx.invokeTool(params, { signal, onUpdate });
	}

	async function callThroughOmp(
		name: string,
		args: unknown,
		signal: AbortSignal | undefined,
		ctx: ExtensionContext,
	): Promise<unknown> {
		const result = await invokeNativeEval(
			{
				language: "js",
				title: `script: ${name}`,
				code: buildNativeToolCode(name, args),
				timeout: 0,
			},
			signal,
			undefined,
			ctx,
		);
		return normalizeNativeToolResult(name, result as NativeToolResultLike);
	}

	async function executeScript(
		params: EvalParams,
		signal: AbortSignal | undefined,
		onUpdate: ((partial: any) => void) | undefined,
		ctx: ExtensionContext,
	) {
		let parsed;
		try {
			parsed = parseCodemodeSource(params.code);
		} catch (error) {
			return {
				content: [
					{
						type: "text" as const,
						text: `Script failed\nScript error: ${error instanceof Error ? error.message : String(error)}`,
					},
				],
				details: { runtime: "script-sandbox", ok: false, error: String(error) },
				isError: true,
			};
		}

		const maxOutputTokens = parsed.options.maxOutputTokens ?? 10_000;
		const timeoutMs = parsed.options.timeoutMs ?? 300_000;
		const catalog = buildToolCatalog(pi.getAllTools(), pi.getActiveTools());
		const tools = buildSandboxTools(catalog, (name, args, callSignal) =>
			callThroughOmp(name, args, callSignal ?? signal, ctx),
		);
		const globals = buildDiscoveryGlobals(catalog);
		const title = params.title ?? "script";
		onUpdate?.({
			content: [
				{
					type: "text",
					text: `Running ${title} in QuickJS with ${catalog.tools.length} callable tools…`,
				},
			],
			details: { runtime: "script-sandbox", running: true, tools: catalog.tools.length },
		});

		const { result, durationMs } = await runCodemode({
			code: parsed.code,
			tools,
			globals,
			store: store.snapshot(),
			signal,
			timeoutMs,
		});
		const storeUpdated = result.ok ? store.commit(pi, result.storeWrites) : false;
		const formatted = formatScriptResult(result, durationMs, maxOutputTokens);
		return {
			content: formatted.content,
			details: {
				runtime: "script-sandbox",
				ok: result.ok,
				durationMs,
				calls: result.calls,
				...(result.ok ? {} : { error: result.error }),
				storeUpdated,
				toolCount: catalog.tools.length,
				...(formatted.spilledPath ? { spilledPath: formatted.spilledPath } : {}),
			},
			isError: formatted.isError,
		};
	}

	pi.registerTool({
		name: "eval",
		label: "Eval / Script Sandbox",
		description: TOOL_DESCRIPTION,
		parameters,
		approval: "exec",
		async execute(_toolCallId, rawParams, signal, onUpdate, ctx) {
			const params = rawParams as unknown as EvalParams;
			if (params.runtime === "quickjs" && params.language !== "js") {
				return {
					content: [{ type: "text", text: 'The "quickjs" runtime requires language "js".' }],
					details: { runtime: "script-sandbox", ok: false },
					isError: true,
				};
			}
			if (params.language === "js" && params.runtime === "quickjs") {
				return executeScript(params, signal, onUpdate, ctx);
			}
			const forwarded: Record<string, unknown> = {
				language: params.language,
				code: params.code,
			};
			if (params.title !== undefined) forwarded.title = params.title;
			if (params.timeout !== undefined) forwarded.timeout = params.timeout;
			if (params.reset !== undefined) forwarded.reset = params.reset;
			return invokeNativeEval(forwarded, signal, onUpdate, ctx);
		},
	});

	pi.registerCommand("script", {
		description: "Inspect or reset the script sandbox tool catalog and state",
		handler: async (args, ctx) => {
			if (!isInteractive(ctx)) return;
			const action = args.trim().toLowerCase();
			const catalog = buildToolCatalog(pi.getAllTools(), pi.getActiveTools());
			if (!action || action === "status") {
				ctx.ui.notify(
					`Script sandbox ready. Callable tools: ${catalog.tools.length}. Use /script tools or /script clear-store.`,
					"info",
				);
				return;
			}
			if (action === "tools") {
				const names = catalog.tools.map(tool => tool.name).join(", ");
				ctx.ui.notify(names || "No callable tools", "info");
				return;
			}
			if (action === "clear-store") {
				const keys = Object.keys(store.snapshot());
				if (keys.length > 0) store.commit(pi, { set: {}, delete: keys });
				ctx.ui.notify(`Cleared ${keys.length} script store ${keys.length === 1 ? "key" : "keys"}.`, "info");
				return;
			}
			ctx.ui.notify("Usage: /script [status|tools|clear-store]", "info");
		},
	});

}

import { fileURLToPath } from "node:url";
import {
	CodemodeSandbox,
	loadQuickJSWasm,
	type CodemodeResult,
	type CodemodeTool,
	type CodemodeWasmModule,
} from "@earendil-works/pi-codemode";
import { acquireWorkerPermit } from "./worker-gate.ts";

const DEFAULT_TIMEOUT_MS = 300_000;
const MEMORY_LIMIT_BYTES = 256 * 1024 * 1024;

let cachedWasm: Promise<CodemodeWasmModule> | undefined;

function getWasm(): Promise<CodemodeWasmModule> {
	cachedWasm ??= loadQuickJSWasm(fileURLToPath(import.meta.resolve("quickjs-wasi/quickjs.wasm")));
	return cachedWasm;
}

function resolveWorkerUrl(): URL {
	return new URL(import.meta.resolve("@earendil-works/pi-codemode/worker"));
}

export interface RunCodemodeOptions {
	code: string;
	tools: CodemodeTool[];
	globals: CodemodeTool[];
	store: Record<string, unknown>;
	signal?: AbortSignal;
	timeoutMs?: number;
}

export async function runCodemode(options: RunCodemodeOptions): Promise<{
	result: CodemodeResult;
	durationMs: number;
}> {
	const releasePermit = await acquireWorkerPermit(options.signal);
	let workerStarted = false;
	let sandbox: CodemodeSandbox | undefined;
	const startedAt = performance.now();
	try {
		sandbox = new CodemodeSandbox({
			tools: options.tools,
			globals: options.globals,
			timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
			memoryLimitBytes: MEMORY_LIMIT_BYTES,
			wasm: await getWasm(),
			workerUrl: resolveWorkerUrl(),
			acquireWorker: () => releasePermit,
			onWorkerStarted(exited) {
				workerStarted = true;
				void exited.then(releasePermit, releasePermit);
			},
		});
		const result = await sandbox.execute(options.code, {
			signal: options.signal,
			store: options.store,
			timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
		});
		return { result, durationMs: performance.now() - startedAt };
	} finally {
		if (sandbox) await sandbox.close().catch(() => {});
		if (!workerStarted) releasePermit();
	}
}

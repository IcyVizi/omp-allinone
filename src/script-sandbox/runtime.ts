import { fileURLToPath } from "node:url";
import type { CodemodeResult, CodemodeTool, CodemodeWasmModule } from "@earendil-works/pi-codemode";
import {
	CodemodeSandbox,
	loadQuickJSWasm,
} from "./vendor/codemode-host.js";
import { acquireWorkerPermit } from "./worker-gate.ts";

const DEFAULT_TIMEOUT_MS = 300_000;
const MEMORY_LIMIT_BYTES = 256 * 1024 * 1024;

let cachedWasm: Promise<CodemodeWasmModule> | undefined;
const WASM_PATH = fileURLToPath(new URL("./vendor/quickjs.wasm", import.meta.url));
const WORKER_URL = new URL("./vendor/codemode-worker.js", import.meta.url);

function getWasm(): Promise<CodemodeWasmModule> {
	cachedWasm ??= loadQuickJSWasm(WASM_PATH);
	return cachedWasm;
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
			workerUrl: WORKER_URL,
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

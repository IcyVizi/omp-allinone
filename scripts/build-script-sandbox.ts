import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { build } from "bun";

const outputDirectory = join("src", "script-sandbox", "vendor");
mkdirSync(outputDirectory, { recursive: true });

const common = {
	target: "bun" as const,
	format: "esm" as const,
	minify: false,
	sourcemap: "none" as const,
	outdir: outputDirectory,
};

await build({
	...common,
	entrypoints: [join("scripts", "entries", "codemode-host.ts")],
	naming: "codemode-host.js",
});
await build({
	...common,
	entrypoints: [join("scripts", "entries", "codemode-worker.ts")],
	naming: "codemode-worker.js",
});
copyFileSync(
	join("node_modules", "quickjs-wasi", "quickjs.wasm"),
	join(outputDirectory, "quickjs.wasm"),
);

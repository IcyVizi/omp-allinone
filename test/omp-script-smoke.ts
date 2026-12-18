import { createAgentSession, SessionManager } from "@oh-my-pi/pi-coding-agent";
import { initializeExtensions } from "@oh-my-pi/pi-coding-agent/modes/runtime-init";

const extensionPath = new URL("../src/script-sandbox/index.ts", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const { session } = await createAgentSession({
	cwd: new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"),
	additionalExtensionPaths: [extensionPath],
	disableExtensionDiscovery: true,
	enableMCP: false,
	skills: [],
	rules: [],
	contextFiles: [],
	promptTemplates: [],
	sessionManager: SessionManager.inMemory(),
});

try {
	await initializeExtensions(session, {
		reportSendError: (action, error) => console.error(action, error),
		reportRuntimeError: error => console.error(error),
	});
	const tool = session.getToolByName("eval");
	if (!tool) throw new Error("eval wrapper was not registered");
	let callNumber = 0;
	const run = async (params: Record<string, unknown>) => {
		callNumber++;
		return tool.execute(`smoke-script-${callNumber}`, params, AbortSignal.timeout(20_000));
	};
	const text = (result: any) =>
		result.content
			.filter((item: any) => item.type === "text")
			.map((item: any) => item.text)
			.join("\n");
	const expectText = (result: any, expected: string, label: string) => {
		const actual = text(result);
		if (result.isError || !actual.includes(expected)) {
			throw new Error(`${label} failed. Expected ${JSON.stringify(expected)} in:\n${actual}`);
		}
	};

	const readResult = await run({
		language: "js",
		runtime: "quickjs",
		code: "const source = await tools.read({ path: 'package.json' }); return JSON.parse(source).name;",
	});
	expectText(readResult, "omp-allinone", "basic read");

	const isolation = await run({
		language: "js",
		runtime: "quickjs",
		code: "return [typeof fetch, typeof process, typeof require, typeof setTimeout].join(',');",
	});
	expectText(isolation, "undefined,undefined,undefined,undefined", "sandbox isolation");

	const parallel = await run({
		language: "js",
		runtime: "quickjs",
		code: "const results = await Promise.allSettled([tools.read({ path: 'package.json' }), tools.read({ path: 'tsconfig.json' })]); return results.map(item => item.status).join(',');",
	});
	expectText(parallel, "fulfilled,fulfilled", "parallel tools");

	const storeWrite = await run({
		language: "js",
		runtime: "quickjs",
		code: 'store("counter", { value: 1 }); return load("counter").value;',
	});
	expectText(storeWrite, "1", "store initial write");
	const storeUpdate = await run({
		language: "js",
		runtime: "quickjs",
		code: 'const current = load("counter"); store("counter", { value: current.value + 1 }); return load("counter").value;',
	});
	expectText(storeUpdate, "2", "store update");
	const storeRead = await run({
		language: "js",
		runtime: "quickjs",
		code: 'return load("counter").value;',
	});
	expectText(storeRead, "2", "store read across calls");

	const discovery = await run({
		language: "js",
		runtime: "quickjs",
		code: 'return await api("read");',
	});
	expectText(discovery, "read", "API discovery");

	const imageResult = await run({
		language: "js",
		runtime: "quickjs",
		code: 'image("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nGQAAAAASUVORK5CYII="); return "image-ok";',
	});
	expectText(imageResult, "image-ok", "image output");
	if (!imageResult.content.some((item: any) => item.type === "image")) {
		throw new Error("image output did not include an image block");
	}

	const nativeResult = await run({
		language: "js",
		code: "return 40 + 2;",
		timeout: 10,
	});
	expectText(nativeResult, "42", "native eval forwarding");

	const timeoutResult = await run({
		language: "js",
		runtime: "quickjs",
		code: '// @options: {"timeout_ms": 150}\nwhile (true) {}',
	});
	if (!timeoutResult.isError || !text(timeoutResult).includes("timeout")) {
		throw new Error(`timeout handling failed:\n${text(timeoutResult)}`);
	}

	console.log(`All ${callNumber} script sandbox checks passed.`);
} finally {
	session.dispose();
}

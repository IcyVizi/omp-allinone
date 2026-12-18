const RESULT_CHUNK_PREFIX = "__allinoneToolResultChunk:";

type NativeContent =
	| { type: "text"; text?: unknown }
	| { type: "image"; data?: unknown; mimeType?: unknown }
	| { type?: unknown };

export interface NativeToolResultLike {
	content?: readonly NativeContent[];
	details?: unknown;
	isError?: boolean;
}

export interface BridgeImage {
	type: "image";
	data: string;
	mimeType: string;
}

export function buildNativeToolCode(toolName: string, args: unknown): string {
	const nameLiteral = JSON.stringify(toolName);
	const argsLiteral = JSON.stringify(args ?? {});
	return [
		`const __name = ${nameLiteral};`,
		`const __args = ${argsLiteral};`,
		`const __value = await tool[__name](__args);`,
		`const __images = __value && typeof __value === "object" && Array.isArray(__value.images) ? __value.images : [];`,
		`const __plain = __images.length > 0 ? { ...__value, images: __images.map((_image, __index) => ({ type: "image", __imageIndex: __index })) } : __value === undefined ? null : __value;`,
		`const __payload = JSON.stringify(__plain);`,
		`for (let __offset = 0; __offset < __payload.length; __offset += 400) console.log("${RESULT_CHUNK_PREFIX}" + __offset + ":" + __payload.slice(__offset, __offset + 400));`,
		`if (__images.length > 0) return __images.map((__image) => ({ type: "image", ...__image }));`,
		`return undefined;`,
	].join("\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function extractImages(result: NativeToolResultLike): BridgeImage[] {
	const images: BridgeImage[] = [];
	for (const item of result.content ?? []) {
		const block = item as { type?: unknown; data?: unknown; mimeType?: unknown };
		if (block.type === "image" && typeof block.data === "string" && typeof block.mimeType === "string") {
			images.push({ type: "image", data: block.data, mimeType: block.mimeType });
		}
	}
	return images;
}

function restoreImages(value: unknown, images: readonly BridgeImage[]): unknown {
	if (!isRecord(value) || !Array.isArray(value.images)) return value;
	return {
		...value,
		images: value.images.map(item => {
			if (!isRecord(item) || typeof item.__imageIndex !== "number") return item;
			const image = images[item.__imageIndex];
			return image ?? item;
		}),
	};
}

function parseMarker(texts: string[]): unknown {
	const joined = texts.join("\n").trim();
	const chunks = new Map<number, string>();
	for (const line of joined.split(/\r?\n/)) {
		const markerIndex = line.indexOf(RESULT_CHUNK_PREFIX);
		if (markerIndex < 0) continue;
		const rest = line.slice(markerIndex + RESULT_CHUNK_PREFIX.length);
		const colon = rest.indexOf(":");
		if (colon < 0) continue;
		const offset = Number(rest.slice(0, colon));
		if (!Number.isInteger(offset) || offset < 0) continue;
		chunks.set(offset, rest.slice(colon + 1));
	}
	if (chunks.size > 0) {
		const payload = [...chunks.entries()]
			.sort(([left], [right]) => left - right)
			.map(([, chunk]) => chunk)
			.join("");
		return JSON.parse(payload);
	}
	throw new Error(
		joined
			? `OMP tool bridge returned an unexpected result: ${joined.slice(0, 500)}`
			: "OMP tool bridge returned no result",
	);
}

export function normalizeToolValue(toolName: string, value: unknown, images: readonly BridgeImage[] = []): unknown {
	const restored = restoreImages(value, images) as any;
	if (isRecord(restored) && restored.hasError === true) {
		throw new Error(typeof restored.text === "string" && restored.text ? restored.text : `${toolName} failed`);
	}
	if (isRecord(restored) && Array.isArray(restored.images)) {
		for (const image of restored.images) {
			if (isRecord(image) && typeof image.data === "string" && !("mimeType" in image) && typeof image.mime_type === "string") {
				image.mimeType = image.mime_type;
			}
			if (isRecord(image) && typeof image.data === "string" && typeof image.mimeType === "string") {
				image.type = "image";
			}
		}
	}

	if (toolName === "read") {
		if (typeof restored === "string") return restored;
		if (isRecord(restored)) {
			const availableImages = Array.isArray(restored.images) ? restored.images : [];
			if (availableImages.length === 1) return availableImages[0];
			if (availableImages.length > 1) return availableImages;
			if (typeof restored.text === "string") return restored.text;
		}
		return restored;
	}

	if (toolName === "bash" && isRecord(restored)) {
		const details = isRecord(restored.details) ? restored.details : {};
		const exitCode = typeof details.exitCode === "number" ? details.exitCode : 0;
		const durationMs = typeof details.durationMs === "number" ? details.durationMs : 0;
		return {
			...details,
			output: typeof restored.text === "string" ? restored.text : "",
			exit_code: exitCode,
			wall_time_seconds: durationMs / 1000,
			truncated: details.truncated === true,
			...(typeof details.fullOutputPath === "string" ? { full_output_path: details.fullOutputPath } : {}),
		};
	}

	if (toolName.startsWith("mcp__") && isRecord(restored)) {
		const content: Array<{ type: "text"; text: string } | BridgeImage> = [];
		if (typeof restored.text === "string" && restored.text) {
			content.push({ type: "text", text: restored.text });
		}
		if (Array.isArray(restored.images)) {
			for (const image of restored.images) {
				if (isRecord(image) && typeof image.data === "string" && typeof image.mimeType === "string") {
					content.push({ type: "image", data: image.data, mimeType: image.mimeType });
				}
			}
		}
		const details = isRecord(restored.details) ? restored.details : {};
		return {
			content,
			isError: restored.hasError === true,
			...(details.structuredContent !== undefined
				? { structuredContent: details.structuredContent }
				: {}),
		};
	}

	return restored;
}

export function normalizeNativeToolResult(toolName: string, result: NativeToolResultLike): unknown {
	const texts = (result.content ?? [])
		.filter((item): item is { type: "text"; text: string } => {
			const block = item as { type?: unknown; text?: unknown };
			return block.type === "text" && typeof block.text === "string";
		})
		.map(item => item.text);
	const images = extractImages(result);
	const details = isRecord(result.details) ? result.details : {};
	if (result.isError === true || details.isError === true) {
		throw new Error(texts.join("\n").trim() || `${toolName} failed`);
	}
	const value = parseMarker(texts);
	return normalizeToolValue(toolName, value, images);
}

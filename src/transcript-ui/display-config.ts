import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@oh-my-pi/pi-coding-agent";

export type DisplayMode = "on" | "compact" | "off";

export interface DisplayConfig {
	mode: DisplayMode;
	excludeRenderers: string[];
	inputClip: number;
	markdownEnhancements: boolean;
}

const DEFAULT_CONFIG: DisplayConfig = {
	mode: "on",
	excludeRenderers: [],
	inputClip: 100,
	markdownEnhancements: true,
};

const CONFIG_DIR = join(getAgentDir(), "omp-allinone");
export const DISPLAY_CONFIG_PATH = join(CONFIG_DIR, "display.json");

function normalizeMode(value: unknown): DisplayMode {
	return value === "on" || value === "compact" || value === "off" ? value : DEFAULT_CONFIG.mode;
}

function normalizeClip(value: unknown): number {
	const parsed = typeof value === "number" ? value : Number(value);
	if (!Number.isFinite(parsed)) return DEFAULT_CONFIG.inputClip;
	return Math.min(500, Math.max(24, Math.floor(parsed)));
}

export function normalizeDisplayConfig(input: unknown): DisplayConfig {
	const source = (input && typeof input === "object" ? input : {}) as Partial<DisplayConfig>;
	const excluded = Array.isArray(source.excludeRenderers)
		? [...new Set(source.excludeRenderers.filter(name => typeof name === "string" && name.trim()))]
		: [];
	return {
		mode: normalizeMode(source.mode),
		excludeRenderers: excluded,
		inputClip: normalizeClip(source.inputClip),
		markdownEnhancements: source.markdownEnhancements !== false,
	};
}

export function loadDisplayConfig(): DisplayConfig {
	try {
		if (!existsSync(DISPLAY_CONFIG_PATH)) return { ...DEFAULT_CONFIG, excludeRenderers: [] };
		return normalizeDisplayConfig(JSON.parse(readFileSync(DISPLAY_CONFIG_PATH, "utf8")));
	} catch {
		return { ...DEFAULT_CONFIG, excludeRenderers: [] };
	}
}

export function saveDisplayConfig(config: DisplayConfig): void {
	mkdirSync(CONFIG_DIR, { recursive: true });
	writeFileSync(DISPLAY_CONFIG_PATH, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

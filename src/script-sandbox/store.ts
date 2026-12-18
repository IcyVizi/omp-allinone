import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import type { CodemodeStoreWrites } from "@earendil-works/pi-codemode";

const STORE_ENTRY_TYPE = "omp-allinone.script-sandbox.store.v1";

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

export class ScriptStore {
	private values: Record<string, unknown> = {};

	restore(ctx: ExtensionContext): void {
		const next: Record<string, unknown> = {};
		const branch = ctx.sessionManager.getBranch() as Array<{
			type?: string;
			customType?: string;
			data?: unknown;
		}>;
		for (const entry of branch) {
			if (entry.type !== "custom" || entry.customType !== STORE_ENTRY_TYPE || !isRecord(entry.data)) {
				continue;
			}
			if (isRecord(entry.data.set)) {
				for (const [key, value] of Object.entries(entry.data.set)) next[key] = value;
			}
			if (Array.isArray(entry.data.delete)) {
				for (const key of entry.data.delete) {
					if (typeof key === "string") delete next[key];
				}
			}
		}
		this.values = next;
	}

	snapshot(): Record<string, unknown> {
		return structuredClone(this.values);
	}

	commit(pi: ExtensionAPI, writes: CodemodeStoreWrites): boolean {
		const setEntries = Object.entries(writes.set);
		if (setEntries.length === 0 && writes.delete.length === 0) return false;
		pi.appendEntry(STORE_ENTRY_TYPE, writes);
		for (const [key, value] of setEntries) this.values[key] = value;
		for (const key of writes.delete) delete this.values[key];
		return true;
	}
}

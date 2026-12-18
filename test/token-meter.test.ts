import { describe, expect, test } from "bun:test";
import tokenMeter from "../src/token-meter/index.ts";

type Handler = (event: any, ctx: any) => void;

describe("token meter", () => {
	test("registers a TUI widget, updates during streaming, and clears on shutdown", async () => {
		const handlers = new Map<string, Handler[]>();
		const pi = {
			on(name: string, handler: Handler) {
				const list = handlers.get(name) ?? [];
				list.push(handler);
				handlers.set(name, list);
			},
			getThinkingLevel: () => "auto",
		} as any;
		const emit = (name: string, event: any, ctx: any) => {
			for (const handler of handlers.get(name) ?? []) handler(event, ctx);
		};
		let widget: readonly string[] | undefined;
		let renderCount = 0;
		const theme = { fg: (_color: string, text: string) => text };
		const sessionManager = {
			getSessionId: () => "meter-test-session",
			getSessionName: () => "meter-test",
			getSessionFile: () => undefined,
		};
		const ctx = {
			hasUI: true,
			mode: "tui",
			model: { provider: "test", id: "model" },
			sessionManager,
			ui: {
				theme,
				setWidget(key: string, content: readonly string[] | undefined) {
					if (key !== "token-meter") return;
					widget = content;
					renderCount++;
				},
			},
		};

		tokenMeter(pi);
		emit("session_start", {}, ctx);
		expect(widget?.join("\n")).toContain("Token rate");

		const message = { role: "assistant", timestamp: Date.now() };
		emit("agent_start", {}, ctx);
		emit("message_start", { message }, ctx);
		await Bun.sleep(120);
		for (let index = 0; index < 4; index++) {
			emit("message_update", { message, assistantMessageEvent: { type: "text_delta", delta: "abcd" } }, ctx);
			await Bun.sleep(30);
		}
		await Bun.sleep(220);
		expect(widget?.join("\n")).toContain("streaming");
		expect(widget?.join("\n")).toContain("tps");

		emit("session_shutdown", {}, ctx);
		expect(widget).toBeUndefined();
		expect(renderCount).toBeGreaterThan(1);
	});

	test("does not start a widget or timer outside TUI", () => {
		const handlers = new Map<string, Handler[]>();
		const pi = {
			on(name: string, handler: Handler) {
				const list = handlers.get(name) ?? [];
				list.push(handler);
				handlers.set(name, list);
			},
			getThinkingLevel: () => "auto",
		} as any;
		let widgets = 0;
		const ctx = {
			hasUI: false,
			mode: "rpc",
			model: undefined,
			sessionManager: {
				getSessionId: () => "headless-test-session",
				getSessionName: () => undefined,
				getSessionFile: () => undefined,
			},
			ui: {
				setWidget() {
					widgets++;
				},
			},
		};
		tokenMeter(pi);
		for (const handler of handlers.get("session_start") ?? []) handler({}, ctx);
		expect(widgets).toBe(0);
	});
});

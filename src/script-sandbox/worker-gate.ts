const GATE_KEY = Symbol.for("omp-allinone.script-sandbox.worker-gate.v1");
const MAX_WORKERS = 2;

type Waiter = {
	resolve: (release: () => void) => void;
	reject: (error: unknown) => void;
	signal?: AbortSignal;
	onAbort?: () => void;
};

class WorkerGate {
	private active = 0;
	private readonly queue: Waiter[] = [];

	acquire(signal?: AbortSignal): Promise<() => void> {
		if (signal?.aborted) return Promise.reject(signal.reason ?? new Error("Script execution aborted"));
		return new Promise((resolve, reject) => {
			const waiter: Waiter = { resolve, reject, signal };
			if (signal) {
				waiter.onAbort = () => {
					const index = this.queue.indexOf(waiter);
					if (index >= 0) this.queue.splice(index, 1);
					reject(signal.reason ?? new Error("Script execution aborted"));
				};
				signal.addEventListener("abort", waiter.onAbort, { once: true });
			}
			this.queue.push(waiter);
			this.drain();
		});
	}

	private drain(): void {
		while (this.active < MAX_WORKERS && this.queue.length > 0) {
			const waiter = this.queue.shift()!;
			if (waiter.signal && waiter.onAbort) {
				waiter.signal.removeEventListener("abort", waiter.onAbort);
			}
			this.active++;
			let released = false;
			const release = () => {
				if (released) return;
				released = true;
				this.active--;
				this.drain();
			};
			waiter.resolve(release);
		}
	}
}

function getGate(): WorkerGate {
	const existing = Reflect.get(globalThis, GATE_KEY) as WorkerGate | undefined;
	if (existing && typeof existing.acquire === "function") return existing;
	const gate = new WorkerGate();
	Reflect.set(globalThis, GATE_KEY, gate);
	return gate;
}

export function acquireWorkerPermit(signal?: AbortSignal): Promise<() => void> {
	return getGate().acquire(signal);
}

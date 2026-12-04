import type { Analysis } from "./dsp";
import type { WorkerRequest } from "./analysis.worker";

type Job = {
  msg: WorkerRequest;
  transfer: Transferable[];
  /** Run on this worker only. The mix sum lives inside one worker, so its jobs must all go there. */
  pin?: number;
  onProgress?: (f: number) => void;
  resolve: (v: { result: Analysis | null; channels?: Float32Array[] }) => void;
  reject: (e: Error) => void;
};

type Slot = { worker: Worker | null; job: Job | null };

export const defaultPoolSize = () =>
  Math.max(1, Math.min(3, (typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 2 : 2) - 1));

export class CancelledError extends Error {
  constructor() {
    super("Cancelled");
    this.name = "CancelledError";
  }
}

/**
 * A few analysis workers, reused across stems. Decoding stays on the main thread
 * (decodeAudioData isn't available in workers); measuring happens here, off it.
 */
export class AnalysisPool {
  private slots: Slot[];
  private queue: Job[] = [];
  private closed = false;

  constructor(size = defaultPoolSize()) {
    this.slots = Array.from({ length: size }, () => ({ worker: null, job: null }));
  }

  /** Jobs waiting for a free worker (not counting ones already running). */
  get waiting() {
    return this.queue.length;
  }

  /** Analyse one stem. `channels` are transferred (not copied) and come back with the result. */
  analyze(channels: Float32Array[], sampleRate: number, onProgress?: (f: number) => void) {
    return this.run(
      { type: "analyze", id: crypto.randomUUID(), channels, sampleRate },
      channels.map((c) => c.buffer),
      undefined,
      onProgress,
    ) as Promise<{ result: Analysis; channels: Float32Array[] }>;
  }

  /** Add a stem to the running mix sum. `channels` are transferred. */
  async mixAdd(mixId: string, channels: Float32Array[]) {
    await this.run({ type: "mix-add", id: crypto.randomUUID(), mixId, channels }, channels.map((c) => c.buffer), 0);
  }

  /** Analyse the summed stems. Runs after every mixAdd queued before it. */
  async mixFinish(mixId: string, sampleRate: number, onProgress?: (f: number) => void) {
    const { result } = await this.run({ type: "mix-finish", id: crypto.randomUUID(), mixId, sampleRate }, [], 0, onProgress);
    return result as Analysis;
  }

  /** Stop everything now: running and queued jobs reject with CancelledError. */
  terminate() {
    this.closed = true;
    const err = new CancelledError();
    for (const s of this.slots) {
      s.worker?.terminate();
      s.worker = null;
      s.job?.reject(err);
      s.job = null;
    }
    for (const j of this.queue.splice(0)) j.reject(err);
  }

  private run(msg: WorkerRequest, transfer: Transferable[], pin?: number, onProgress?: (f: number) => void) {
    if (this.closed) return Promise.reject(new CancelledError());
    return new Promise<{ result: Analysis | null; channels?: Float32Array[] }>((resolve, reject) => {
      this.queue.push({ msg, transfer, pin, onProgress, resolve, reject });
      this.pump();
    });
  }

  private pump() {
    this.slots.forEach((slot, i) => {
      if (slot.job) return;
      // First queued job this worker may take. Queue order is kept, so pinned mix jobs run in order.
      const qi = this.queue.findIndex((j) => j.pin === undefined || j.pin === i);
      if (qi < 0) return;
      const [job] = this.queue.splice(qi, 1);
      slot.job = job;
      this.worker(i).postMessage(job.msg, job.transfer);
    });
  }

  private worker(i: number) {
    const slot = this.slots[i];
    if (slot.worker) return slot.worker;
    const w = new Worker(new URL("./analysis.worker.ts", import.meta.url), { type: "module" });
    const finish = () => {
      slot.job = null;
      this.pump();
    };
    w.onmessage = (e) => {
      const msg = e.data;
      const job = slot.job;
      if (!job || msg.id !== job.msg.id) return;
      if (msg.type === "progress") job.onProgress?.(msg.fraction);
      else if (msg.type === "done") {
        finish();
        job.resolve({ result: msg.result, channels: msg.channels });
      } else {
        finish();
        job.reject(new Error(msg.message));
      }
    };
    w.onerror = (e) => {
      const job = slot.job;
      finish();
      job?.reject(new Error(e.message || "Analysis failed"));
    };
    slot.worker = w;
    return w;
  }
}

/// <reference lib="webworker" />
import { analyze, mixInto, type Analysis } from "./dsp";

export type WorkerRequest =
  | { type: "analyze"; id: string; channels: Float32Array[]; sampleRate: number }
  /** Add one stem's PCM into the running sum for `mixId`. */
  | { type: "mix-add"; id: string; mixId: string; channels: Float32Array[] }
  /** Analyse the finished sum for `mixId` and drop it. */
  | { type: "mix-finish"; id: string; mixId: string; sampleRate: number };

const post = (msg: unknown, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(msg, transfer);
const analysisBuffers = (a: Analysis) => [a.loud, a.lo, a.mid, a.hi, a.shortTerm].map((x) => x.buffer);

const mixes = new Map<string, [Float32Array, Float32Array]>();

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  const { id } = msg;
  try {
    if (msg.type === "analyze") {
      const result = analyze(msg.channels, msg.sampleRate, (fraction) => post({ id, type: "progress", fraction }));
      // Hand the PCM back too, so the main thread can pass it on to the mix sum without copying it again.
      post({ id, type: "done", result, channels: msg.channels }, [...analysisBuffers(result), ...msg.channels.map((c) => c.buffer)]);
    } else if (msg.type === "mix-add") {
      mixes.set(msg.mixId, mixInto(mixes.get(msg.mixId) ?? null, msg.channels));
      post({ id, type: "done", result: null });
    } else {
      const sum = mixes.get(msg.mixId);
      mixes.delete(msg.mixId);
      if (!sum) throw new Error("Nothing to mix");
      const result = analyze(sum, msg.sampleRate, (fraction) => post({ id, type: "progress", fraction }));
      post({ id, type: "done", result }, analysisBuffers(result));
    }
  } catch (err) {
    post({ id, type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};

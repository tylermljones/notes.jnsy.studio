/// <reference lib="webworker" />
import { analyze } from "./dsp";

type Req = { id: string; channels: Float32Array[]; sampleRate: number };

self.onmessage = (e: MessageEvent<Req>) => {
  const { id, channels, sampleRate } = e.data;
  try {
    const result = analyze(channels, sampleRate, (fraction) => self.postMessage({ id, type: "progress", fraction }));
    const transfer = [result.loud, result.lo, result.mid, result.hi, result.shortTerm].map((a) => a.buffer);
    (self as unknown as Worker).postMessage({ id, type: "done", result }, transfer);
  } catch (err) {
    self.postMessage({ id, type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};

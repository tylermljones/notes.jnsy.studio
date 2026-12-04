import type { Analysis } from "./dsp";

/** Decode in the main thread (decodeAudioData isn't available in workers), analyse off it. */
export async function analyzeBuffer(buffer: AudioBuffer, onProgress: (f: number) => void): Promise<Analysis> {
  const channels: Float32Array[] = [];
  for (let c = 0; c < Math.min(2, buffer.numberOfChannels); c++) channels.push(buffer.getChannelData(c).slice());
  const worker = new Worker(new URL("./analysis.worker.ts", import.meta.url), { type: "module" });
  const id = crypto.randomUUID();
  try {
    return await new Promise<Analysis>((resolve, reject) => {
      worker.onmessage = (e) => {
        const msg = e.data;
        if (msg.id !== id) return;
        if (msg.type === "progress") onProgress(msg.fraction);
        else if (msg.type === "done") resolve(msg.result as Analysis);
        else reject(new Error(msg.message));
      };
      worker.onerror = (e) => reject(new Error(e.message || "Analysis failed"));
      worker.postMessage({ id, channels, sampleRate: buffer.sampleRate }, channels.map((c) => c.buffer));
    });
  } finally {
    worker.terminate();
  }
}

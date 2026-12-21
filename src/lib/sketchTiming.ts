// Pure timing maths for voice sketches. No browser APIs, so Node tests can import it.

export function loopSeconds(sketch: { bpm: number; bars: number; click: boolean; loopSeconds?: number }): number {
  if (sketch.click) return (sketch.bars * 4 * 60) / sketch.bpm;
  return sketch.loopSeconds ?? 0; // 0 = first take has not set the length yet
}

export type CaptureWindow = { startFrame: number; endFrame: number };

export function captureWindow(p: {
  loopStartFrame: number;
  sampleRate: number;
  loopFrames: number;
  outputLatency: number;
  inputLatency: number;
}): CaptureWindow {
  // The singer hears the backing late (output latency) and the mic delivers
  // it late (input latency), so what they sang for the loop start arrives
  // that much later in the capture. Shift the window to catch it.
  const startFrame = p.loopStartFrame + Math.round((p.outputLatency + p.inputLatency) * p.sampleRate);
  return { startFrame, endFrame: startFrame + p.loopFrames };
}

// Blocks carry absolute frame numbers; anything the capture never reached stays 0.
export function cutWindow(blocks: { frame: number; samples: Float32Array }[], window: CaptureWindow): Float32Array {
  const out = new Float32Array(window.endFrame - window.startFrame);
  for (const b of blocks) {
    const from = Math.max(b.frame, window.startFrame);
    const to = Math.min(b.frame + b.samples.length, window.endFrame);
    if (to <= from) continue;
    out.set(b.samples.subarray(from - b.frame, to - b.frame), from - window.startFrame);
  }
  return out;
}

export function nudgeFrames(nudgeMs: number, sampleRate: number): number {
  return Math.round((nudgeMs / 1000) * sampleRate);
}

// Circular shift: positive delays the audio, negative advances it.
// Rotating (not trimming) keeps the layer exactly one loop long.
export function rotateSamples(samples: Float32Array, shiftFrames: number): Float32Array {
  const n = samples.length;
  const out = new Float32Array(n);
  if (n === 0) return out;
  const s = ((shiftFrames % n) + n) % n;
  out.set(samples.subarray(n - s), 0);
  out.set(samples.subarray(0, n - s), s);
  return out;
}

export function beatTimes(bpm: number, bars: number, startTime: number): number[] {
  return Array.from({ length: bars * 4 }, (_, i) => startTime + (i * 60) / bpm);
}

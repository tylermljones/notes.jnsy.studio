// Pure helpers for the Voice sketch card. No browser APIs, so Node tests can import them.
import type { Journal, Sketch, SketchLayer } from "./journal.ts";

/** "Layer 3", or "Layer 3 (cut short)". Skips numbers already used, since layers can be deleted. */
export function nextLayerName(sketch: Sketch, cutShort: boolean): string {
  const taken = new Set(sketch.layers.map((l) => l.name.replace(/ \(cut short\)$/, "")));
  let n = sketch.layers.length + 1;
  while (taken.has(`Layer ${n}`)) n++;
  return cutShort ? `Layer ${n} (cut short)` : `Layer ${n}`;
}

/** BPM and bars can only change while there are no layers: changing them later would break the alignment. The click is only a sound, so it is never locked. */
export const setupLocked = (sketch: Sketch) => sketch.layers.length > 0;

const mapSketch = (j: Journal, sketchId: string, fn: (s: Sketch) => Sketch): Journal => {
  if (!j.sketches?.some((s) => s.id === sketchId)) return j;
  return { ...j, sketches: j.sketches.map((s) => (s.id === sketchId ? fn(s) : s)) };
};

/** Add a saved take. The loop length comes from bars and BPM, so a take never changes it. */
export function addLayerToSketch(j: Journal, sketchId: string, layer: SketchLayer): Journal {
  return mapSketch(j, sketchId, (s) => ({ ...s, layers: [...s.layers, layer] }));
}

/** Remove a layer. With none left, any legacy stored loop length is forgotten so bars and BPM rule again. */
export function removeLayerFromSketch(j: Journal, sketchId: string, layerId: string): Journal {
  return mapSketch(j, sketchId, (s) => {
    const layers = s.layers.filter((l) => l.id !== layerId);
    const { loopSeconds: _drop, ...rest } = s;
    return layers.length === 0 ? { ...rest, layers } : { ...s, layers };
  });
}

/** Simple linear resample, for a layer recorded on a device whose audio runs at another rate. Good enough for voice. */
export function resampleLinear(samples: Float32Array, from: number, to: number): Float32Array {
  if (from === to || samples.length === 0) return samples;
  const n = Math.round((samples.length * to) / from);
  const out = new Float32Array(n);
  const step = from / to;
  for (let i = 0; i < n; i++) {
    const pos = i * step;
    const i0 = Math.min(Math.floor(pos), samples.length - 1);
    const i1 = Math.min(i0 + 1, samples.length - 1);
    const f = pos - i0;
    out[i] = samples[i0] * (1 - f) + samples[i1] * f;
  }
  return out;
}

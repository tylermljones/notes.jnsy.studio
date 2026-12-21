// Pure helpers for the Voice sketch card. No browser APIs, so Node tests can import them.
import type { Journal, Sketch, SketchLayer } from "./journal.ts";
import { audibleStems } from "./stems.ts";
import { nudgeFrames, rotateSamples } from "./sketchTiming.ts";
import { mixLayers } from "./wav.ts";

/** "Layer 3", or "Layer 3 (cut short)". Skips numbers already used, since layers can be deleted. */
export function nextLayerName(sketch: Sketch, cutShort: boolean): string {
  const taken = new Set(sketch.layers.map((l) => l.name.replace(/ \(cut short\)$/, "")));
  let n = sketch.layers.length + 1;
  while (taken.has(`Layer ${n}`)) n++;
  return cutShort ? `Layer ${n} (cut short)` : `Layer ${n}`;
}

/** BPM, bars and click can only change while there are no layers: changing them later would break the alignment. */
export const setupLocked = (sketch: Sketch) => sketch.layers.length > 0;

/** "free": the first take of a click-off sketch, which sets the loop length. Everything else records one pass. */
export const recordMode = (sketch: Sketch): "free" | "pass" => (!sketch.click && sketch.layers.length === 0 ? "free" : "pass");

const mapSketch = (j: Journal, sketchId: string, fn: (s: Sketch) => Sketch): Journal => {
  if (!j.sketches?.some((s) => s.id === sketchId)) return j;
  return { ...j, sketches: j.sketches.map((s) => (s.id === sketchId ? fn(s) : s)) };
};

/** Add a saved take. The first click-off layer fixes the loop length; later ones never change it. */
export function addLayerToSketch(j: Journal, sketchId: string, layer: SketchLayer, seconds: number): Journal {
  return mapSketch(j, sketchId, (s) => ({
    ...s,
    loopSeconds: !s.click && s.layers.length === 0 ? seconds : s.loopSeconds,
    layers: [...s.layers, layer],
  }));
}

/** Remove a layer. With no layers left a click-off sketch forgets its loop length, so the next take sets a new one. */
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

/**
 * The mix for "Use as draft": only the layers you would hear (same mute/solo rule as stems), each at its
 * volume and nudged, summed and repeated `passes` times. Null when nothing is audible.
 */
export function mixAudible(layers: (SketchLayer & { samples: Float32Array })[], sampleRate: number, passes = 1): Float32Array | null {
  const audible = audibleStems(layers);
  const parts = layers
    .filter((l) => audible.has(l.id))
    .map((l) => ({
      samples: rotateSamples(l.samples, nudgeFrames(l.nudgeMs, sampleRate)),
      // Same floor as playback: the bottom of the fader is silence.
      gain: l.volumeDb <= -60 ? 0 : Math.pow(10, l.volumeDb / 20),
    }));
  if (parts.length === 0) return null;
  const one = mixLayers(parts);
  const out = new Float32Array(one.length * passes);
  for (let p = 0; p < passes; p++) out.set(one, p * one.length);
  return out;
}

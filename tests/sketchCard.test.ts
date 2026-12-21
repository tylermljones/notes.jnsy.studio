import { test } from "node:test";
import assert from "node:assert/strict";
import { addLayerToSketch, mixAudible, nextLayerName, recordMode, removeLayerFromSketch, resampleLinear, setupLocked } from "../src/lib/sketchCard.ts";
import type { Journal, Sketch, SketchLayer } from "../src/lib/journal.ts";

const layer = (id: string, name: string): SketchLayer => ({ id, name, volumeDb: 0, muted: false, soloed: false, nudgeMs: 0, createdAt: 1 });
const sketch = (over: Partial<Sketch> = {}): Sketch => ({ id: "s1", name: "Idea", bpm: 90, bars: 4, click: true, layers: [], createdAt: 1, ...over });
const journal = (sketches: Sketch[]) => ({ id: "j", sketches }) as unknown as Journal;

test("nextLayerName counts up and skips names already taken", () => {
  assert.equal(nextLayerName(sketch(), false), "Layer 1");
  assert.equal(nextLayerName(sketch({ layers: [layer("a", "Layer 1")] }), false), "Layer 2");
  // Layer 1 was deleted, so there is one layer but "Layer 2" is taken.
  assert.equal(nextLayerName(sketch({ layers: [layer("a", "Layer 2")] }), false), "Layer 3");
  assert.equal(nextLayerName(sketch({ layers: [layer("a", "Layer 1")] }), true), "Layer 2 (cut short)");
  assert.equal(nextLayerName(sketch({ layers: [layer("a", "Layer 1 (cut short)")] }), false), "Layer 2");
});

test("setup (bpm, bars, click) is locked once there is a layer", () => {
  assert.equal(setupLocked(sketch()), false);
  assert.equal(setupLocked(sketch({ layers: [layer("a", "x")] })), true);
});

test("recordMode: free only for the first layer with the click off", () => {
  assert.equal(recordMode(sketch()), "pass");
  assert.equal(recordMode(sketch({ click: false })), "free");
  assert.equal(recordMode(sketch({ click: false, layers: [layer("a", "x")], loopSeconds: 2 })), "pass");
});

test("addLayerToSketch appends, and the first click-off layer sets loopSeconds", () => {
  const j = addLayerToSketch(journal([sketch({ click: false })]), "s1", layer("l1", "Layer 1"), 2.5);
  assert.equal(j.sketches![0].layers.length, 1);
  assert.equal(j.sketches![0].loopSeconds, 2.5);
  const j2 = addLayerToSketch(j, "s1", layer("l2", "Layer 2"), 9);
  assert.equal(j2.sketches![0].loopSeconds, 2.5); // later layers never change the loop
  const on = addLayerToSketch(journal([sketch()]), "s1", layer("l1", "Layer 1"), 2.5);
  assert.equal(on.sketches![0].loopSeconds, undefined);
});

test("addLayerToSketch leaves the journal alone when the sketch is gone", () => {
  const j = journal([sketch()]);
  assert.equal(addLayerToSketch(j, "nope", layer("l", "x"), 1), j);
});

test("removing the last layer of a click-off sketch frees the loop length", () => {
  const s = sketch({ click: false, loopSeconds: 2, layers: [layer("a", "x"), layer("b", "y")] });
  const one = removeLayerFromSketch(journal([s]), "s1", "a");
  assert.equal(one.sketches![0].loopSeconds, 2);
  const none = removeLayerFromSketch(one, "s1", "b");
  assert.equal(none.sketches![0].layers.length, 0);
  assert.equal(none.sketches![0].loopSeconds, undefined);
});

test("resampleLinear keeps the length in seconds and the shape", () => {
  const up = resampleLinear(Float32Array.from([0, 1, 0, -1]), 4, 8);
  assert.equal(up.length, 8);
  assert.equal(up[0], 0);
  assert.equal(up[2], 1);
  assert.ok(Math.abs(up[1] - 0.5) < 1e-6);
  const same = Float32Array.from([1, 2]);
  assert.equal(resampleLinear(same, 44100, 44100), same);
  assert.equal(resampleLinear(new Float32Array(0), 1, 2).length, 0);
  assert.equal(resampleLinear(new Float32Array(48000), 48000, 44100).length, 44100);
});

const mixLayer = (id: string, samples: number[], over: Partial<SketchLayer> = {}) => ({ ...layer(id, id), ...over, samples: Float32Array.from(samples) });

test("mixAudible sums audible layers and leaves muted ones out", () => {
  const out = mixAudible([mixLayer("a", [0.25, 0.25]), mixLayer("b", [0.5, 0], { muted: true })], 44100)!;
  assert.deepEqual([...out], [0.25, 0.25]);
});

test("mixAudible: a solo isolates, and a muted solo stays silent", () => {
  const layers = [mixLayer("a", [0.1, 0.1]), mixLayer("b", [0.2, 0.2], { soloed: true }), mixLayer("c", [0.4, 0.4], { soloed: true, muted: true })];
  const out = mixAudible(layers, 44100)!;
  assert.ok(Math.abs(out[0] - 0.2) < 1e-6);
});

test("mixAudible applies volume as gain", () => {
  const out = mixAudible([mixLayer("a", [0.5, -0.5], { volumeDb: -6.0206 })], 44100)!;
  assert.ok(Math.abs(out[0] - 0.25) < 1e-3);
  assert.ok(Math.abs(out[1] + 0.25) < 1e-3);
  assert.deepEqual([...mixAudible([mixLayer("a", [0.5], { volumeDb: -60 })], 44100)!], [0]); // the fader floor is silence, as in playback
});

test("mixAudible shifts a layer by its nudge, wrapping round the loop", () => {
  // 1000 Hz rate: 2 ms is 2 frames.
  const out = mixAudible([mixLayer("a", [1, 0, 0, 0, 0], { nudgeMs: 2 })], 1000)!;
  assert.deepEqual([...out], [0, 0, 1, 0, 0]);
});

test("mixAudible repeats the loop when asked, and is null when nothing is audible", () => {
  const out = mixAudible([mixLayer("a", [0.5, 0.25])], 44100, 2)!;
  assert.deepEqual([...out], [0.5, 0.25, 0.5, 0.25]);
  assert.equal(mixAudible([mixLayer("a", [0.5], { muted: true })], 44100), null);
  assert.equal(mixAudible([], 44100), null);
});

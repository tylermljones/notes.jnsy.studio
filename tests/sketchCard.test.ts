import { test } from "node:test";
import assert from "node:assert/strict";
import { addLayerToSketch, nextLayerName, removeLayerFromSketch, resampleLinear, setupLocked } from "../src/lib/sketchCard.ts";
import type { Journal, Sketch, SketchLayer } from "../src/lib/journal.ts";

const layer = (id: string, name: string): SketchLayer => ({ id, name, volumeDb: 0, muted: false, soloed: false, createdAt: 1 });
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

test("setup (bpm, bars) is locked once there is a layer; the click is never part of it", () => {
  assert.equal(setupLocked(sketch()), false);
  assert.equal(setupLocked(sketch({ layers: [layer("a", "x")] })), true);
});

test("addLayerToSketch appends and never touches the loop length, with the click on or off", () => {
  for (const click of [true, false]) {
    const j = addLayerToSketch(journal([sketch({ click })]), "s1", layer("l1", "Layer 1"));
    assert.equal(j.sketches![0].layers.length, 1);
    assert.equal(j.sketches![0].loopSeconds, undefined);
    assert.equal(addLayerToSketch(j, "s1", layer("l2", "Layer 2")).sketches![0].layers.length, 2);
  }
});

test("addLayerToSketch leaves the journal alone when the sketch is gone", () => {
  const j = journal([sketch()]);
  assert.equal(addLayerToSketch(j, "nope", layer("l", "x")), j);
});

test("removing the last layer forgets any legacy stored loop length", () => {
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

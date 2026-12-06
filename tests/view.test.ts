import { test } from "node:test";
import assert from "node:assert/strict";
import { centreOn, clampView, follow, fullView, isZoomed, loopStartOffset, MIN_SPAN, panBy, playTime, rulerStep, zoomAround } from "../src/lib/view.ts";

const D = 180;
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

test("clampView: stays inside the track, no closer than MIN_SPAN, no wider than the track", () => {
  assert.deepEqual(clampView({ start: -10, end: 20 }, D), { start: 0, end: 30 });
  assert.deepEqual(clampView({ start: 170, end: 200 }, D), { start: 150, end: 180 });
  assert.deepEqual(clampView({ start: 50, end: 51 }, D), { start: 50, end: 50 + MIN_SPAN });
  assert.deepEqual(clampView({ start: -50, end: 500 }, D), { start: 0, end: D });
  assert.deepEqual(clampView({ start: 0, end: 10 }, 2), { start: 0, end: 2 }); // short track
});

test("zoomAround: the anchor stays put on screen", () => {
  const v = zoomAround(fullView(D), 0.5, 45, D);
  close(v.end - v.start, 90);
  // 45 s was a quarter of the way across before, and still is.
  close((45 - v.start) / (v.end - v.start), 0.25);
  assert.ok(isZoomed(v, D));
  // Zooming out past the whole track just shows the whole track.
  assert.deepEqual(zoomAround(v, 10, 45, D), fullView(D));
  assert.ok(!isZoomed(fullView(D), D));
});

test("panBy and centreOn keep the zoom", () => {
  const v = { start: 20, end: 50 };
  assert.deepEqual(panBy(v, 10, D), { start: 30, end: 60 });
  assert.deepEqual(panBy(v, -100, D), { start: 0, end: 30 });
  assert.deepEqual(centreOn(v, 100, D), { start: 85, end: 115 });
});

test("follow: turns the page only when the playhead leaves the view", () => {
  const v = { start: 20, end: 50 };
  assert.equal(follow(v, 35, D), v);
  const next = follow(v, 50.5, D);
  close(next.end - next.start, 30);
  assert.ok(next.start < 50.5 && next.start > 49);
  assert.deepEqual(follow(v, 179, D), { start: 150, end: 180 });
});

test("rulerStep: a sensible number of labels", () => {
  for (const span of [3, 10, 30, 90, 180, 600, 1800]) {
    const n = span / rulerStep(span);
    assert.ok(n >= 2 && n <= 12, `${span} s gives ${n} labels`);
  }
});

test("playTime: plain, looped from inside, looped from before the loop", () => {
  assert.equal(playTime(10, 5, D, null), 15);
  assert.equal(playTime(10, 500, D, null), D);
  const loop = { start: 20, end: 30 };
  close(playTime(25, 3, D, loop), 28);
  close(playTime(25, 7, D, loop), 22); // wrapped once
  close(playTime(25, 27, D, loop), 22); // wrapped three times
  close(playTime(5, 10, D, loop), 15); // not reached the loop yet
  close(playTime(5, 30, D, loop), 25); // reached it, wrapped
});

test("loopStartOffset: past the loop's end starts at its start", () => {
  const loop = { start: 20, end: 30 };
  assert.equal(loopStartOffset(40, loop), 20);
  assert.equal(loopStartOffset(25, loop), 25);
  assert.equal(loopStartOffset(5, loop), 5);
  assert.equal(loopStartOffset(40, null), 40);
});

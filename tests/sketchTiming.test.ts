import { test } from "node:test";
import assert from "node:assert/strict";
import { beatTimes, captureWindow, clickSchedule, cutWindow, loopSeconds, nudgeFrames, rotateSamples } from "../src/lib/sketchTiming.ts";

test("loopSeconds uses bars and bpm when the click is on", () => {
  assert.equal(loopSeconds({ bpm: 120, bars: 2, click: true }), 4);
  assert.equal(loopSeconds({ bpm: 60, bars: 1, click: true, loopSeconds: 99 }), 4);
});

test("loopSeconds uses the stored length when the click is off, or 0 if unset", () => {
  assert.equal(loopSeconds({ bpm: 120, bars: 2, click: false, loopSeconds: 7.5 }), 7.5);
  assert.equal(loopSeconds({ bpm: 120, bars: 2, click: false }), 0);
});

test("captureWindow adds output and input latency to the start", () => {
  assert.deepEqual(
    captureWindow({ loopStartFrame: 1000, sampleRate: 48000, loopFrames: 500, outputLatency: 0, inputLatency: 0 }),
    { startFrame: 1000, endFrame: 1500 },
  );
  assert.deepEqual(
    captureWindow({ loopStartFrame: 1000, sampleRate: 48000, loopFrames: 500, outputLatency: 0.01, inputLatency: 0.005 }),
    { startFrame: 1000 + 720, endFrame: 1000 + 720 + 500 },
  );
});

const block = (frame: number, ...v: number[]) => ({ frame, samples: Float32Array.from(v) });
const win = { startFrame: 10, endFrame: 16 };

test("cutWindow: blocks fully inside", () => {
  const out = cutWindow([block(10, 1, 2, 3), block(13, 4, 5, 6)], win);
  assert.deepEqual(Array.from(out), [1, 2, 3, 4, 5, 6]);
});

test("cutWindow: blocks straddling both edges", () => {
  const out = cutWindow([block(8, 9, 9, 1, 2), block(14, 5, 6, 9, 9)], win);
  assert.deepEqual(Array.from(out), [1, 2, 0, 0, 5, 6]);
});

test("cutWindow: capture missing the start is padded with silence", () => {
  const out = cutWindow([block(13, 4, 5, 6)], win);
  assert.deepEqual(Array.from(out), [0, 0, 0, 4, 5, 6]);
});

test("cutWindow: capture ending early is padded; empty list is all silence", () => {
  assert.deepEqual(Array.from(cutWindow([block(10, 1, 2)], win)), [1, 2, 0, 0, 0, 0]);
  assert.deepEqual(Array.from(cutWindow([], win)), [0, 0, 0, 0, 0, 0]);
});

test("cutWindow ignores blocks wholly outside the window", () => {
  const out = cutWindow([block(0, 7, 7), block(20, 7, 7)], win);
  assert.deepEqual(Array.from(out), [0, 0, 0, 0, 0, 0]);
});

test("nudgeFrames rounds and allows negatives", () => {
  assert.equal(nudgeFrames(10, 48000), 480);
  assert.equal(nudgeFrames(-10, 48000), -480);
  assert.equal(nudgeFrames(0.01, 44100), 0);
  assert.equal(nudgeFrames(1.5, 44100), 66);
});

test("rotateSamples delays for positive shifts and advances for negative", () => {
  const x = Float32Array.of(1, 2, 3, 4);
  assert.deepEqual(Array.from(rotateSamples(x, 1)), [4, 1, 2, 3]);
  assert.deepEqual(Array.from(rotateSamples(x, -1)), [2, 3, 4, 1]);
  assert.deepEqual(Array.from(rotateSamples(x, 0)), [1, 2, 3, 4]);
});

test("rotateSamples wraps big shifts, returns a new array, handles empty", () => {
  const x = Float32Array.of(1, 2, 3, 4);
  assert.deepEqual(Array.from(rotateSamples(x, 5)), [4, 1, 2, 3]);
  assert.deepEqual(Array.from(rotateSamples(x, -9)), [2, 3, 4, 1]);
  assert.notEqual(rotateSamples(x, 0), x);
  assert.equal(rotateSamples(new Float32Array(0), 3).length, 0);
});

test("beatTimes gives bars*4 evenly spaced times from the start", () => {
  const t = beatTimes(120, 2, 1);
  assert.equal(t.length, 8);
  assert.equal(t[0], 1);
  assert.equal(t[1], 1.5);
  assert.equal(t[7], 4.5);
});

test("clickSchedule: count-in ends one beat before the loop, accents on bar starts", () => {
  const beats = clickSchedule({ bpm: 120, bars: 1, loopStart: 10, countInBeats: 4, click: true });
  assert.deepEqual(beats.map((b) => b.time), [8, 8.5, 9, 9.5, 10, 10.5, 11, 11.5]);
  assert.deepEqual(beats.map((b) => b.accent), [true, false, false, false, true, false, false, false]);
});

test("clickSchedule: a short count-in still counts bars back from the loop start", () => {
  const beats = clickSchedule({ bpm: 60, bars: 1, loopStart: 10, countInBeats: 2, click: true });
  assert.deepEqual(beats.slice(0, 2).map((b) => b.accent), [false, false]);
  assert.equal(beats[0].time, 8);
});

test("clickSchedule: click off gives no beats", () => {
  assert.deepEqual(clickSchedule({ bpm: 90, bars: 2, loopStart: 5, countInBeats: 4, click: false }), []);
});

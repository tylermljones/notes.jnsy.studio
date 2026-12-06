import { test } from "node:test";
import assert from "node:assert/strict";
import { analyze, bandColour, bandReferences, matchGainDb, sumStems } from "../src/lib/dsp.ts";

const sine = (freq: number, amp: number, seconds: number, fs: number) => {
  const x = new Float32Array(Math.round(seconds * fs));
  for (let i = 0; i < x.length; i++) x[i] = amp * Math.sin((2 * Math.PI * freq * i) / fs);
  return x;
};

// EBU Tech 3341 test 1: a 997 Hz stereo sine at -23 dBFS reads -23.0 LUFS (±0.1).
const A23 = Math.pow(10, -23 / 20);
for (const fs of [44100, 48000, 96000]) {
  test(`integrated loudness of -23 dBFS 997 Hz stereo sine @ ${fs} Hz is -23.0 LUFS`, () => {
    const ch = sine(997, A23, 20, fs);
    const a = analyze([ch, ch.slice()], fs);
    assert.ok(Math.abs(a.integrated - -23) < 0.1, `got ${a.integrated}`);
    assert.ok(Math.abs(a.maxShortTerm - -23) < 0.1, `short-term ${a.maxShortTerm}`);
    assert.ok(Math.abs(a.samplePeakDb - -23) < 0.05, `peak ${a.samplePeakDb}`);
  });
}

test("relative gating ignores a quiet tail", () => {
  const fs = 48000;
  const loud = sine(997, A23, 10, fs);
  const quiet = sine(997, 0.001, 10, fs); // -60 dBFS, below the relative gate
  const ch = new Float32Array(loud.length + quiet.length);
  ch.set(loud);
  ch.set(quiet, loud.length);
  const a = analyze([ch, ch.slice()], fs);
  assert.ok(Math.abs(a.integrated - -23) < 0.15, `got ${a.integrated}`);
});

test("band colours: bass reads red, mids green, highs blue", () => {
  const fs = 48000;
  const parts = [sine(80, 0.3, 2, fs), sine(800, 0.3, 2, fs), sine(6000, 0.3, 2, fs)];
  const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.length; }
  const a = analyze([all], fs);
  const ref = bandReferences(a);
  const at = (sec: number) => {
    const s = Math.floor(sec / a.sliceSeconds);
    return bandColour(a.lo[s], a.mid[s], a.hi[s], ref);
  };
  const dominant = (c: number[]) => c.indexOf(Math.max(...c));
  assert.equal(dominant(at(1)), 0);
  assert.equal(dominant(at(3)), 1);
  assert.equal(dominant(at(5)), 2);
});

test("summing two identical -23 dBFS stems reads about -17 LUFS (+6.02 dB in phase)", () => {
  const fs = 48000;
  const ch = sine(997, A23, 20, fs);
  const stem = [ch, ch.slice()];
  const a = analyze(sumStems([stem, [ch.slice(), ch.slice()]]), fs);
  assert.ok(Math.abs(a.integrated - -16.98) < 0.1, `got ${a.integrated}`);
});

test("a mono stem in the sum feeds both channels", () => {
  const fs = 48000;
  const ch = sine(997, A23, 20, fs);
  const a = analyze(sumStems([[ch], [ch.slice(), ch.slice()]]), fs);
  assert.ok(Math.abs(a.integrated - -16.98) < 0.1, `got ${a.integrated}`);
  const [l, r] = sumStems([[ch]]);
  assert.equal(l[100], r[100]);
});

test("mixInto grows the sum when a later stem is longer", () => {
  const short = new Float32Array([1, 1]);
  const long = new Float32Array([1, 1, 1, 1]);
  const [l, r] = sumStems([[short], [long, long]]);
  assert.deepEqual([...l], [2, 2, 1, 1]);
  assert.deepEqual([...r], [2, 2, 1, 1]);
});

test("matchGainDb: turns a louder reference down, caps boosts, ignores silence", () => {
  assert.equal(matchGainDb(-14, -8), -6);
  assert.equal(matchGainDb(-9, -20), 6);
  assert.equal(matchGainDb(-Infinity, -8), 0);
});

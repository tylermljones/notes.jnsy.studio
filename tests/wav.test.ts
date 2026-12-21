import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeWavMono, encodeWav, mixLayers } from "../src/lib/wav.ts";

const bytes = async (b: Blob) => await b.arrayBuffer();

test("encodeWav writes a correct 44-byte header", async () => {
  const buf = await bytes(encodeWav(new Float32Array(10), 48000));
  const v = new DataView(buf);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  assert.equal(buf.byteLength, 44 + 20);
  assert.equal(tag(0), "RIFF");
  assert.equal(v.getUint32(4, true), 36 + 20);
  assert.equal(tag(8), "WAVE");
  assert.equal(tag(12), "fmt ");
  assert.equal(v.getUint32(16, true), 16);
  assert.equal(v.getUint16(20, true), 1); // PCM
  assert.equal(v.getUint16(22, true), 1); // mono
  assert.equal(v.getUint32(24, true), 48000);
  assert.equal(v.getUint32(28, true), 96000); // byte rate
  assert.equal(v.getUint16(32, true), 2); // block align
  assert.equal(v.getUint16(34, true), 16);
  assert.equal(tag(36), "data");
  assert.equal(v.getUint32(40, true), 20);
});

test("encodeWav clamps samples to [-1, 1]", async () => {
  const out = decodeWavMono(await bytes(encodeWav(Float32Array.of(2, -2, 0.5), 44100)));
  assert.ok(Math.abs(out.samples[0] - 1) < 1 / 32768 + 1e-9);
  assert.ok(Math.abs(out.samples[1] + 1) < 1 / 32768 + 1e-9);
  assert.ok(Math.abs(out.samples[2] - 0.5) < 1 / 32768);
});

test("round trip is exact to 16-bit quantisation", async () => {
  const x = new Float32Array(1000);
  for (let i = 0; i < x.length; i++) x[i] = 0.9 * Math.sin(i * 0.1);
  const out = decodeWavMono(await bytes(encodeWav(x, 44100)));
  assert.equal(out.sampleRate, 44100);
  assert.equal(out.samples.length, x.length);
  for (let i = 0; i < x.length; i++) assert.ok(Math.abs(out.samples[i] - x[i]) <= 1 / 32768, `sample ${i}`);
});

test("empty input round trips", async () => {
  const out = decodeWavMono(await bytes(encodeWav(new Float32Array(0), 48000)));
  assert.equal(out.samples.length, 0);
  assert.equal(out.sampleRate, 48000);
});

test("decodeWavMono skips extra chunks before data", async () => {
  const plain = new Uint8Array(await bytes(encodeWav(Float32Array.of(0.25, -0.25), 48000)));
  const extra = new Uint8Array([0x4c, 0x49, 0x53, 0x54, 3, 0, 0, 0, 1, 2, 3, 0]); // LIST, 3 bytes + 1 pad
  const merged = new Uint8Array(plain.length + extra.length);
  merged.set(plain.subarray(0, 36));
  merged.set(extra, 36);
  merged.set(plain.subarray(36), 36 + extra.length);
  const out = decodeWavMono(merged.buffer);
  assert.equal(out.samples.length, 2);
  assert.ok(Math.abs(out.samples[0] - 0.25) < 1 / 32768);
});

test("decodeWavMono rejects things that are not mono 16-bit PCM WAV", async () => {
  assert.throws(() => decodeWavMono(new ArrayBuffer(10)), /WAV/);
  assert.throws(() => decodeWavMono(new TextEncoder().encode("hello world, not a wav file at all, nope nope").buffer), /WAV/);
  const stereo = new Uint8Array(await bytes(encodeWav(new Float32Array(4), 48000)));
  new DataView(stereo.buffer).setUint16(22, 2, true);
  assert.throws(() => decodeWavMono(stereo.buffer), /mono/);
  const bits = new Uint8Array(await bytes(encodeWav(new Float32Array(4), 48000)));
  new DataView(bits.buffer).setUint16(34, 24, true);
  assert.throws(() => decodeWavMono(bits.buffer), /16-bit/);
  const noData = new Uint8Array(await bytes(encodeWav(new Float32Array(4), 48000))).slice(0, 36);
  assert.throws(() => decodeWavMono(noData.buffer), /data/);
});

test("mixLayers sums with gain, pads short layers and clamps", () => {
  const out = mixLayers([
    { samples: Float32Array.of(0.5, 0.5, 0.5), gain: 1 },
    { samples: Float32Array.of(0.25), gain: 2 },
  ]);
  assert.deepEqual(Array.from(out), [1, 0.5, 0.5]);
  const loud = mixLayers([
    { samples: Float32Array.of(0.9, -0.9), gain: 1 },
    { samples: Float32Array.of(0.9, -0.9), gain: 1 },
  ]);
  assert.deepEqual(Array.from(loud), [1, -1]);
});

test("mixLayers of nothing is empty", () => {
  assert.equal(mixLayers([]).length, 0);
});

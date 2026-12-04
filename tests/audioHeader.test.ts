import { test } from "node:test";
import assert from "node:assert/strict";
import { readAudioHeader } from "../src/lib/audioHeader.ts";

function wav(channels: number, sampleRate: number, frames: number) {
  const dataSize = frames * channels * 2;
  const b = new ArrayBuffer(44 + dataSize);
  const v = new DataView(b);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + dataSize, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * channels * 2, true);
  v.setUint16(32, channels * 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, dataSize, true);
  return b;
}

test("reads channels and duration from a WAV header", () => {
  const info = readAudioHeader(wav(2, 48000, 96000));
  assert.deepEqual(info, { channels: 2, duration: 2 });
  // Only the first bytes are needed: the data chunk's size is in its header.
  assert.deepEqual(readAudioHeader(wav(1, 44100, 44100).slice(0, 64)), { channels: 1, duration: 1 });
});

test("reads an AIFF COMM chunk", () => {
  const b = new ArrayBuffer(12 + 26);
  const v = new DataView(b);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "FORM"); v.setUint32(4, 30); str(8, "AIFF");
  str(12, "COMM"); v.setUint32(16, 18);
  v.setInt16(20, 2); v.setUint32(22, 44100 * 3); v.setInt16(26, 16);
  // 44100 as an 80-bit extended float
  v.setUint16(28, 0x400e); v.setUint32(30, 0xac440000); v.setUint32(34, 0);
  assert.deepEqual(readAudioHeader(b), { channels: 2, duration: 3 });
});

test("other formats return null", () => {
  assert.equal(readAudioHeader(new TextEncoder().encode("ID3\u0004 not a wav file").buffer as ArrayBuffer), null);
  assert.equal(readAudioHeader(new ArrayBuffer(4)), null);
});

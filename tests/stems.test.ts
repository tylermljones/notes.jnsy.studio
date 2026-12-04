import { test } from "node:test";
import assert from "node:assert/strict";
import {
  audibleStems,
  cleanStemName,
  guessKind,
  isAudioFileName,
  isEffectivelyMono,
  orderStems,
  shortStems,
  trackNumber,
  type StemKind,
} from "../src/lib/stems.ts";

test("cleanStemName: spec examples", () => {
  assert.equal(cleanStemName("03_Vox Lead.wav"), "vox lead");
  assert.equal(cleanStemName("Kick-In_bounce.aif"), "kick in");
  assert.equal(cleanStemName("12 - SYNTH PAD (stem).wav"), "synth pad");
});

test("cleanStemName: separators, suffixes and edge cases", () => {
  assert.equal(cleanStemName("3.Snare Top.wav"), "snare top");
  assert.equal(cleanStemName("Bass_DI_print.flac"), "bass di");
  assert.equal(cleanStemName("pad_st.wav"), "pad");
  assert.equal(cleanStemName("Lead Vox_mono_bounce.wav"), "lead vox");
  assert.equal(cleanStemName("guitar__left---double.mp3"), "guitar left double");
  assert.equal(cleanStemName("kick"), "kick"); // no extension
  assert.equal(cleanStemName("07.wav"), "07"); // all-numeric keeps its number rather than vanishing
  assert.equal(cleanStemName("123.wav"), "123");
  assert.equal(cleanStemName("808 Bass.wav"), "808 bass"); // 808 is part of the name, not a track number
  assert.equal(cleanStemName("bounce.wav"), "bounce"); // a suffix alone isn't stripped to nothing
});

test("trackNumber", () => {
  assert.equal(trackNumber("03_Vox.wav"), 3);
  assert.equal(trackNumber("12 - Pad.wav"), 12);
  assert.equal(trackNumber("Vox.wav"), null);
  assert.equal(trackNumber("808 Bass.wav"), null);
});

test("guessKind: keyword table and whole-word matching", () => {
  assert.equal(guessKind("kick in"), "drums");
  assert.equal(guessKind("oh l"), "drums");
  assert.equal(guessKind("sub"), "bass");
  assert.equal(guessKind("808"), "bass");
  assert.equal(guessKind("bassoon"), "other");
  assert.equal(guessKind("lead"), "synth");
  assert.equal(guessKind("lead vox"), "vox");
  assert.equal(guessKind("vox lead"), "vox");
  assert.equal(guessKind("bgv"), "vox");
  assert.equal(guessKind("gtr rhythm"), "guitar");
  assert.equal(guessKind("rhodes"), "keys");
  assert.equal(guessKind("synth pad"), "synth");
  assert.equal(guessKind("riser"), "fx");
  assert.equal(guessKind("kick2"), "drums");
  assert.equal(guessKind("strings"), "other");
  assert.equal(guessKind("hatred"), "other"); // "hat" only as a whole word
  assert.equal(guessKind("hats"), "drums"); // plain plurals count
  assert.equal(guessKind("backing vocals"), "vox");
  assert.equal(guessKind("lead vocals"), "vox");
  assert.equal(guessKind("pads"), "synth");
});

test("orderStems: by track number when every file has one", () => {
  const s = (fileName: string, name: string, kind: StemKind) => ({ fileName, name, kind });
  const out = orderStems([s("10_vox.wav", "vox", "vox"), s("2_kick.wav", "kick", "drums"), s("01_pad.wav", "pad", "synth")]);
  assert.deepEqual(out.map((x) => x.name), ["pad", "kick", "vox"]);
});

test("orderStems: by kind then name otherwise", () => {
  const out = orderStems([
    { fileName: "vox.wav", name: "vox", kind: "vox" as const },
    { fileName: "snare.wav", name: "snare", kind: "drums" as const },
    { fileName: "01_kick.wav", name: "kick", kind: "drums" as const },
    { fileName: "piano.wav", name: "piano", kind: "keys" as const },
    { fileName: "bass.wav", name: "bass", kind: "bass" as const },
  ]);
  assert.deepEqual(out.map((x) => x.name), ["kick", "snare", "bass", "piano", "vox"]);
});

const st = (id: string, muted = false, soloed = false) => ({ id, muted, soloed });

test("audibleStems: no solo plays every unmuted stem", () => {
  assert.deepEqual([...audibleStems([st("a"), st("b", true), st("c")])], ["a", "c"]);
});

test("audibleStems: one solo plays only that stem", () => {
  assert.deepEqual([...audibleStems([st("a"), st("b", false, true), st("c")])], ["b"]);
});

test("audibleStems: solo and mute on the same stem means silence from it", () => {
  assert.deepEqual([...audibleStems([st("a"), st("b", true, true), st("c", false, true)])], ["c"]);
  assert.deepEqual([...audibleStems([st("a"), st("b", true, true)])], []);
});

test("audibleStems: all muted", () => {
  assert.equal(audibleStems([st("a", true), st("b", true)]).size, 0);
});

test("isEffectivelyMono", () => {
  const l = Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i / 10));
  assert.ok(isEffectivelyMono(l, l.slice()));
  const r = l.slice();
  r[500] += 1e-6;
  assert.ok(isEffectivelyMono(l, r), "tiny differences still count as mono");
  r[500] += 1e-3;
  assert.ok(!isEffectivelyMono(l, r));
  assert.ok(!isEffectivelyMono(l, l.slice(1)));
});

test("isAudioFileName", () => {
  assert.ok(isAudioFileName("Kick.WAV"));
  assert.ok(isAudioFileName("stems/pad.aiff"));
  assert.ok(!isAudioFileName("._Kick.wav"));
  assert.ok(!isAudioFileName("notes.txt"));
  assert.ok(!isAudioFileName("noext"));
});

test("shortStems: flags stems more than 50 ms short", () => {
  const out = shortStems([{ n: "a", duration: 60 }, { n: "b", duration: 59.97 }, { n: "c", duration: 58 }]);
  assert.deepEqual(out.map((x) => x.n), ["c"]);
});

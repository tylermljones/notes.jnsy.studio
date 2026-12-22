import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyLibrary, fromLibrary, LibraryError, parseLibrary, serializeLibrary, toLibrary } from "../src/lib/library.ts";
import { newJournal, type Journal, type TasteItem } from "../src/lib/journal.ts";
import type { Group } from "../src/lib/journalGroups.ts";

const group: Group = { id: "g1", name: "Album", description: "Songs", order: 0, createdAt: 1, updatedAt: 2 };
const item = (id: string, kind: TasteItem["kind"], extra: Partial<TasteItem> = {}): TasteItem => ({ id, kind, title: id, note: "", createdAt: 1, ...extra });

const textOnly = (): Journal => ({
  ...newJournal("Night Drive", "music", 5),
  id: "j1",
  groupId: "g1",
  order: 3,
  brief: { inspiration: "rain", idea: "slow", wants: "warm" },
  taste: [item("t1", "link", { url: "https://example.com" })],
  auditNotes: [{ id: "a1", text: "too loud", resolved: false, createdAt: 1 }],
});

const withFiles = (): Journal => ({
  ...textOnly(),
  taste: [
    item("t1", "link", { url: "https://example.com" }),
    item("t2", "link", { url: "https://example.com/b", preview: { hasImage: true } }),
    item("t3", "image"),
  ],
  assets: [
    { id: "s1", name: "Kick", kind: "audio", why: "", hasFile: true, fileName: "kick.wav", createdAt: 1 },
    { id: "s2", name: "Idea", kind: "text", why: "", hasFile: false, createdAt: 1 },
  ],
  draft: { name: "draft.wav", size: 10, type: "audio/wav", addedAt: 1, sessionId: "secret-session" },
  final: { name: "final.png", size: 20, type: "image/png", addedAt: 2 },
  releaseItems: [item("r1", "video")],
});

test("round trip of a text-only journal and group is equal", () => {
  const out = fromLibrary(toLibrary([textOnly()], [group]));
  assert.deepEqual(out.journals, [textOnly()]);
  assert.deepEqual(out.groups, [group]);
});

test("files become markers and sessionId is dropped", () => {
  const j = toLibrary([withFiles()], []).journals.j1;
  assert.deepEqual(j.draft, { name: "draft.wav", size: 10, type: "audio/wav", addedAt: 1, fileElsewhere: true });
  assert.deepEqual(j.final, { name: "final.png", size: 20, type: "image/png", addedAt: 2, fileElsewhere: true });
  assert.equal(j.taste[1].fileElsewhere, true);
  assert.equal(j.taste[2].fileElsewhere, true);
  assert.equal(j.releaseItems?.[0].fileElsewhere, true);
  assert.equal(j.assets[0].fileElsewhere, true);
  assert.equal(j.assets[1].fileElsewhere, undefined);
});

test("a link without a preview image has no marker", () => {
  const j = toLibrary([withFiles()], []).journals.j1;
  assert.equal("fileElsewhere" in j.taste[0], false);
});

test("toLibrary deep copies, leaving the input alone", () => {
  const src = withFiles();
  const doc = toLibrary([src], [group]);
  doc.journals.j1.brief.idea = "changed";
  assert.equal(src.brief.idea, "slow");
  assert.equal(src.draft?.sessionId, "secret-session");
  assert.equal("fileElsewhere" in (src.draft ?? {}), false);
});

test("serialised text has no sessionId", () => {
  const text = serializeLibrary(toLibrary([withFiles()], [group]));
  assert.equal(text.includes("sessionId"), false);
  assert.equal(text.includes("secret-session"), false);
});

test("serialise then parse gives the same document", () => {
  const doc = toLibrary([withFiles()], [group]);
  assert.deepEqual(parseLibrary(serializeLibrary(doc)), doc);
});

test("emptyLibrary is a valid empty document", () => {
  const doc = emptyLibrary();
  assert.deepEqual(doc, { format: "journal-library", version: 1, journals: {}, groups: {} });
  assert.deepEqual(parseLibrary(serializeLibrary(doc)), doc);
});

test("parse rejects junk, wrong format and newer versions", () => {
  assert.throws(() => parseLibrary("not json"), LibraryError);
  assert.throws(() => parseLibrary("[]"), LibraryError);
  assert.throws(() => parseLibrary("null"), LibraryError);
  assert.throws(() => parseLibrary(JSON.stringify({ format: "other", version: 1, journals: {}, groups: {} })), LibraryError);
  assert.throws(() => parseLibrary(JSON.stringify({ ...emptyLibrary(), version: 2 })), LibraryError);
  assert.throws(() => parseLibrary(JSON.stringify({ format: "journal-library", version: 1 })), LibraryError);
});

import { mergeJournalCopies } from "../src/lib/journalMerge.ts";

test("mergeJournalCopies keeps typing and a remote change to another field, and local file flags", () => {
  const loaded = { ...newJournal("j", "music", 1), id: "j1", final: { name: "f.wav", size: 1, type: "audio/wav", addedAt: 2 } };
  const local = { ...loaded, brief: { ...loaded.brief, idea: "typed" }, updatedAt: 10 };
  const stored = { ...loaded, reflection: "from elsewhere", updatedAt: 20 };
  const out = mergeJournalCopies(loaded, local, stored);
  assert.equal(out.brief.idea, "typed");
  assert.equal(out.reflection, "from elsewhere");
  assert.equal(out.final?.fileElsewhere, undefined, "we hold the file");
});

import { newLayer, newSketch, sketchSlot } from "../src/lib/journal.ts";
import { resolve } from "../src/lib/library.ts";

const withSketch = (): Journal => {
  const k = { ...newSketch("chorus idea", 1), id: "k1", layers: [{ ...newLayer("hum bass", 2), id: "l1" }, { ...newLayer("melody", 3), id: "l2" }] };
  return { ...textOnly(), sketches: [k] };
};

test("sketch helpers: defaults and slot name", () => {
  const k = newSketch("x", 7);
  assert.deepEqual({ bpm: k.bpm, bars: k.bars, click: k.click, layers: k.layers, createdAt: k.createdAt }, { bpm: 90, bars: 4, click: true, layers: [], createdAt: 7 });
  const l = newLayer("y", 8);
  assert.deepEqual({ volumeDb: l.volumeDb, muted: l.muted, soloed: l.soloed, createdAt: l.createdAt }, { volumeDb: 0, muted: false, soloed: false, createdAt: 8 });
  // A new section starts from the previous card's tempo and click.
  const next = newSketch("y", 9, { bpm: 120, click: false });
  assert.deepEqual({ bpm: next.bpm, bars: next.bars, click: next.click }, { bpm: 120, bars: 4, click: false });
  assert.equal(sketchSlot("a", "b"), "sketch/a/b");
});

test("toLibrary marks every sketch layer as elsewhere and leaves the source alone", () => {
  const src = withSketch();
  const j = toLibrary([src], []).journals.j1;
  assert.deepEqual(j.sketches?.[0].layers.map((l) => l.fileElsewhere), [true, true]);
  assert.equal(src.sketches?.[0].layers[0].fileElsewhere, undefined);
});

test("a journal without sketches stays without the field", () => {
  const j = toLibrary([textOnly()], []).journals.j1;
  assert.equal("sketches" in j, false);
  assert.equal("sketches" in resolve(j, textOnly()), false);
});

test("sketches survive serialise and parse", () => {
  const doc = toLibrary([withSketch()], []);
  assert.deepEqual(parseLibrary(serializeLibrary(doc)), doc);
});

test("resolve keeps the state of a local layer that holds its audio", () => {
  const local = withSketch();
  local.sketches![0].layers[1].fileElsewhere = true; // l2's bytes are not here
  const merged = toLibrary([local], []).journals.j1;
  merged.sketches![0].layers.push({ ...newLayer("new remote", 4), id: "l3", fileElsewhere: true });
  const out = resolve(merged, local).sketches![0].layers;
  assert.equal(out[0].fileElsewhere, undefined, "we hold l1");
  assert.equal(out[1].fileElsewhere, true, "we never had l2");
  assert.equal(out[2].fileElsewhere, true, "l3 is only on the other device");
});

test("mergeJournalCopies keeps sketches from a local edit and a stored remote change", () => {
  const loaded = withSketch();
  const local = { ...loaded, sketches: [{ ...loaded.sketches![0], name: "renamed here" }], updatedAt: 10 };
  const stored = { ...loaded, reflection: "elsewhere", updatedAt: 20 };
  const out = mergeJournalCopies(loaded, local, stored);
  assert.equal(out.sketches?.[0].name, "renamed here");
  assert.deepEqual(out.sketches?.[0].layers.map((l) => l.id), ["l1", "l2"]);
  assert.equal(out.sketches?.[0].layers[0].fileElsewhere, undefined, "we hold the audio");
  assert.equal(out.reflection, "elsewhere");
  // A layer added on the other device arrives too, marked as elsewhere.
  const remote = { ...loaded, sketches: [{ ...loaded.sketches![0], layers: [...loaded.sketches![0].layers, { ...newLayer("far", 5), id: "l9" }] }], updatedAt: 30 };
  const out2 = mergeJournalCopies(loaded, local, remote);
  assert.deepEqual(out2.sketches?.[0].layers.map((l) => l.id), ["l1", "l2", "l9"]);
  assert.equal(out2.sketches?.[0].name, "renamed here");
});

test("resolve leaves a file marked elsewhere when this device only had the words about it", () => {
  const asset = { id: "a1", name: "Hero", kind: "", why: "", hasFile: false, createdAt: 1 };
  const link = item("l1", "link", { url: "https://example.com" });
  const local: Journal = { ...textOnly(), assets: [asset], taste: [link] };
  // The other device then attached a file, and its link preview arrived.
  const merged: Journal = {
    ...local,
    assets: [{ ...asset, hasFile: true, fileName: "hero.png", fileElsewhere: true }],
    taste: [{ ...link, preview: { hasImage: true }, fileElsewhere: true }],
  };
  const out = resolve(merged, local);
  assert.equal(out.assets[0].fileElsewhere, true);
  assert.equal(out.taste[0].fileElsewhere, true);
});

test("resolve leaves an asset elsewhere when the other device attached a different file to it", () => {
  const mine = { id: "a1", name: "Hero", kind: "", why: "", hasFile: true, fileName: "mine.png", createdAt: 1 };
  const local: Journal = { ...textOnly(), assets: [mine] };
  const merged: Journal = { ...local, assets: [{ ...mine, fileName: "theirs.png", fileElsewhere: true }] };
  assert.equal(resolve(merged, local).assets[0].fileElsewhere, true);
  // The same file is still recognised as held here.
  const same: Journal = { ...local, assets: [{ ...mine, fileElsewhere: true }] };
  assert.equal(resolve(same, local).assets[0].fileElsewhere, undefined);
});

// Merge-on-save: `stored` is behind the screen for anything this tab has only just added.
const savedOver = (loaded: Journal, local: Journal) => mergeJournalCopies(loaded, local, { ...loaded, reflection: "from elsewhere", updatedAt: 20 });
const blank = (): Journal => ({ ...newJournal("j", "visual", 1), id: "j1" });
const ref = (name: string, addedAt: number) => ({ name, size: 1, type: "image/png", addedAt });
const emptyAsset = { id: "a1", name: "Hero", kind: "", why: "", hasFile: false, createdAt: 1 };

test("mergeJournalCopies knows this device holds a file it has just attached to an asset", () => {
  const loaded = { ...blank(), assets: [emptyAsset] };
  const local = { ...loaded, assets: [{ ...emptyAsset, hasFile: true, fileName: "hero.png" }], updatedAt: 10 };
  const out = savedOver(loaded, local);
  assert.equal(out.assets[0].hasFile, true);
  assert.equal(out.assets[0].fileElsewhere, undefined);
  assert.equal(out.reflection, "from elsewhere");
});

test("mergeJournalCopies knows this device holds a link picture that has just arrived", () => {
  const link = item("l1", "link", { url: "https://example.com" });
  const loaded = { ...blank(), taste: [link] };
  const local = { ...loaded, taste: [{ ...link, preview: { hasImage: true } }], updatedAt: 10 };
  assert.equal(savedOver(loaded, local).taste[0].fileElsewhere, undefined);
});

test("mergeJournalCopies knows this device holds the files of new items and a new draft and final", () => {
  const loaded = blank();
  const local: Journal = {
    ...loaded,
    taste: [item("t1", "image")],
    releaseItems: [item("r1", "image")],
    assets: [{ ...emptyAsset, hasFile: true, fileName: "hero.png" }],
    draft: { ...ref("draft.png", 5), sessionId: "s1" },
    final: ref("final.png", 6),
    updatedAt: 10,
  };
  const out = savedOver(loaded, local);
  for (const x of [out.taste[0], out.releaseItems![0], out.assets[0], out.draft!, out.final!]) assert.equal(x.fileElsewhere, undefined);
  assert.equal(out.draft?.sessionId, "s1", "the audio stays linked");
});

test("mergeJournalCopies leaves a final replaced on the other device marked elsewhere", () => {
  const loaded = { ...blank(), final: ref("mine.png", 2) };
  const local = { ...loaded, reflection: "typed", updatedAt: 10 };
  const stored: Journal = { ...loaded, final: { ...ref("theirs.png", 3), fileElsewhere: true }, updatedAt: 20 };
  const out = mergeJournalCopies(loaded, local, stored);
  assert.equal(out.final?.name, "theirs.png");
  assert.equal(out.final?.fileElsewhere, true);
  assert.equal(out.reflection, "typed");
});

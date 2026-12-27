import { test } from "node:test";
import assert from "node:assert/strict";
import { JournalFileError, packJournal, readJournalFile } from "../src/lib/journalFile.ts";
import { newJournal } from "../src/lib/journal.ts";

const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

test("a journal packs and reads back with its files byte for byte", async () => {
  const j = { ...newJournal("Night drive", "visual", 5), tighten: "less low end" };
  const files = new Map([
    ["draft", new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: "image/png" })],
    ["taste/a", new Blob(["hello"], { type: "text/plain" })],
  ]);
  const packed = packJournal(j, files, null);
  const back = await readJournalFile(packed);
  assert.deepEqual(back.journal, j);
  assert.deepEqual([...back.entries.keys()].sort(), ["draft", "taste/a"]);
  assert.deepEqual(await bytes(back.entries.get("draft")!), new Uint8Array([1, 2, 3, 4, 5]));
  assert.equal(back.entries.get("draft")!.type, "image/png");
  assert.equal(await back.entries.get("taste/a")!.text(), "hello");
  assert.equal(back.sessionNotes, null);
});

test("session notes travel with the file", async () => {
  const j = newJournal("Song", "music");
  const notes = [{ id: "n1", start: 1, end: null, text: "drags", resolved: false, createdAt: 1, stemId: null }];
  const back = await readJournalFile(packJournal(j, new Map(), { notes }));
  assert.deepEqual(back.sessionNotes, notes);
});

test("files that aren't a journal backup are refused with a plain message", async () => {
  const good = packJournal(newJournal("x", "other"), new Map([["draft", new Blob(["abcdefgh"])]]), null);
  const buf = await bytes(good);

  await assert.rejects(readJournalFile(new Blob(['{"hello":1}'])), JournalFileError);
  await assert.rejects(readJournalFile(new Blob([])), JournalFileError);
  // Cut off in the middle of the stored files.
  await assert.rejects(readJournalFile(new Blob([buf.slice(0, buf.length - 3)])), (e: Error) => e instanceof JournalFileError && /incomplete|cut/i.test(e.message));
  // A newer format version than this app knows.
  const future = Buffer.from(await bytes(packJournal(newJournal("x", "other"), new Map(), null)));
  const at = future.indexOf('"version":1');
  assert.ok(at > 0);
  future.write('"version":2', at);
  await assert.rejects(readJournalFile(new Blob([future])), /newer/);
});

import { newLayer, newSketch, sketchSlot } from "../src/lib/journal.ts";

test("sketches and their layer audio slots travel in the file", async () => {
  const k = { ...newSketch("idea", 1), layers: [newLayer("bass", 1), newLayer("lead", 1)] };
  const j = { ...newJournal("Song", "music", 5), sketches: [k] };
  const files = new Map(k.layers.map((l, i) => [sketchSlot(k.id, l.id), new Blob([new Uint8Array([i, 9, 9])], { type: "audio/wav" })]));
  const back = await readJournalFile(packJournal(j, files, null));
  assert.deepEqual(back.journal.sketches, [k]);
  assert.deepEqual([...back.entries.keys()].sort(), k.layers.map((l) => sketchSlot(k.id, l.id)).sort());
  assert.deepEqual(await bytes(back.entries.get(sketchSlot(k.id, k.layers[1].id))!), new Uint8Array([1, 9, 9]));
});

test("a backup with broken list entries is refused, not saved where it would break the app and sync", async () => {
  const good = newJournal("x", "music");
  for (const broken of [
    { taste: [null] },
    { assets: ["a"] },
    { auditNotes: [{}] },
    { releaseItems: {} },
    { sketches: [{ id: "s" }] },
    { sketches: [{ id: "s", layers: [null] }] },
  ]) {
    const file = packJournal({ ...good, ...broken } as never, new Map(), null);
    await assert.rejects(readJournalFile(file), JournalFileError, JSON.stringify(broken));
  }
});

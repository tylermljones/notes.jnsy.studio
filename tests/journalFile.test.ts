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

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

// The editor saves by merging with what's stored. Nothing may land between its read and its write.
import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { toLibrary } from "../src/lib/library.ts";
import { applyLibrary, readLibrary } from "../src/lib/libraryStore.ts";
import { newJournal, type Journal } from "../src/lib/journal.ts";
import { loadJournal, saveEdited, saveNewJournal } from "../src/lib/journalDb.ts";

test("a change from sync that arrives while the editor is saving is kept", async () => {
  const loaded = await saveNewJournal({ ...newJournal("song", "music", 1), id: "j1" });
  const local: Journal = { ...loaded, tighten: "typed here", updatedAt: 3 };
  const before = await readLibrary();
  const remote = toLibrary([{ ...loaded, reflection: "from the phone", updatedAt: 2 }], []);

  // Both start together, as when a poll finishes during a save.
  const saving = saveEdited(loaded, local);
  const applying = applyLibrary(remote, before);
  const [saved, applied] = await Promise.all([saving, applying]);

  const stored = (await loadJournal("j1"))!;
  assert.equal(stored.tighten, "typed here");
  // Either sync waited its turn and saw the save (so it will merge again), or the save merged sync's change.
  assert.ok(!applied.applied || stored.reflection === "from the phone");
  assert.equal(saved.tighten, "typed here");
});

test("a save merges a change already stored", async () => {
  const loaded = await saveNewJournal({ ...newJournal("song", "music", 1), id: "j2" });
  await applyLibrary(toLibrary([(await loadJournal("j1"))!, { ...loaded, reflection: "from the phone", updatedAt: 2 }], []));
  const saved = await saveEdited(loaded, { ...loaded, tighten: "typed here", updatedAt: 3 });
  assert.equal(saved.tighten, "typed here");
  assert.equal(saved.reflection, "from the phone");
});

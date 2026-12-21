import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDB } from "idb";
import { DB_NAME } from "../src/lib/db.ts";
import { newJournal } from "../src/lib/journal.ts";
import { deleteJournal, listJournals, loadJournal, saveJournal, saveNewJournal } from "../src/lib/journalDb.ts";
import { buildLayout, moveJournal, UNGROUPED } from "../src/lib/journalBoard.ts";
import { createGroup, deleteGroup, listGroups, loadBoard, moveJournalToGroup, saveLayout, updateGroup } from "../src/lib/journalGroups.ts";
import { JOURNAL_FORMAT, JOURNAL_VERSION, packJournal, readJournalFile } from "../src/lib/journalFile.ts";

const ids = (js: { id: string }[]) => js.map((j) => j.id);

// Must run first: it seeds the database as version 3 (journals, no groups) before anything opens it.
test("a v3 database upgrades to v4 and keeps its journals, newest first", async () => {
  const old = newJournal("Older", "music", 100);
  const newer = newJournal("Newer", "software", 200);
  const v3 = await openDB(DB_NAME, 3, {
    upgrade(d) {
      d.createObjectStore("projects", { keyPath: "id" }).createIndex("updatedAt", "updatedAt");
      d.createObjectStore("audio");
      d.createObjectStore("journals", { keyPath: "id" }).createIndex("updatedAt", "updatedAt");
      d.createObjectStore("files");
    },
  });
  await v3.put("journals", old);
  await v3.put("journals", newer);
  v3.close();

  assert.deepEqual(await listGroups(), []);
  const board = await loadBoard();
  assert.deepEqual(board.journals.map((j) => j.name), ["Newer", "Older"]);
  assert.ok(board.journals.every((j) => j.groupId === null && typeof j.order === "number"));
  assert.deepEqual((await loadJournal(old.id))?.brief, old.brief);
  // Placing them doesn't count as working on them.
  assert.equal((await loadJournal(old.id))?.updatedAt, 100);
  for (const j of board.journals) await deleteJournal(j.id);
});

test("groups: create, edit, and new ones land on top", async () => {
  const a = await createGroup(" Stillness ", " the piece ", 1);
  const b = await createGroup("Second", "", 2);
  assert.deepEqual((await listGroups()).map((g) => g.name), ["Second", "Stillness"]);
  assert.equal(a.name, "Stillness");
  await updateGroup(a.id, { name: "Stillness 2", description: "changed" }, 9);
  const after = (await listGroups()).find((g) => g.id === a.id)!;
  assert.deepEqual([after.name, after.description, after.updatedAt, after.createdAt], ["Stillness 2", "changed", 9, 1]);
  for (const g of await listGroups()) await deleteGroup(g.id);
});

test("new journals go to the top of Ungrouped", async () => {
  const one = await saveNewJournal(newJournal("one", "music"));
  const two = await saveNewJournal(newJournal("two", "music"));
  const three = await saveNewJournal(newJournal("three", "music"));
  assert.deepEqual(ids(await listJournals()), [three.id, two.id, one.id]);
  for (const j of [one, two, three]) await deleteJournal(j.id);
});

test("move between groups, reorder, and the layout is saved in one go", async () => {
  const g1 = await createGroup("G1", "");
  const g2 = await createGroup("G2", "");
  const a = await saveNewJournal(newJournal("a", "music"));
  const b = await saveNewJournal(newJournal("b", "music"));
  const c = await saveNewJournal(newJournal("c", "music"));

  await moveJournalToGroup(a.id, g1.id);
  await moveJournalToGroup(b.id, g1.id); // top of g1
  let layout = buildLayout(await listGroups(), (await loadBoard()).journals);
  assert.deepEqual(layout.lists[g1.id], [b.id, a.id]);
  assert.deepEqual(layout.lists[UNGROUPED], [c.id]);

  // Drag-style: a into g2 at the front, groups swapped, c above b in g1.
  layout = moveJournal(layout, a.id, g2.id, null);
  layout = moveJournal(layout, c.id, g1.id, b.id);
  layout = { ...layout, groups: [g1.id, g2.id] };
  const before = (await loadJournal(a.id))!.updatedAt;
  await saveLayout(layout);

  const board = await loadBoard();
  const again = buildLayout(board.groups, board.journals);
  assert.deepEqual(again, layout);
  assert.deepEqual(again.groups, [g1.id, g2.id]);
  assert.equal((await loadJournal(a.id))!.updatedAt, before);

  // Back out to Ungrouped.
  await moveJournalToGroup(a.id, null);
  assert.equal((await loadJournal(a.id))!.groupId, null);
  assert.equal(buildLayout((await loadBoard()).groups, (await loadBoard()).journals).lists[UNGROUPED][0], a.id);

  for (const j of [a, b, c]) await deleteJournal(j.id);
  for (const g of [g1, g2]) await deleteGroup(g.id);
});

test("deleting a group keeps its journals and moves them to the top of Ungrouped", async () => {
  const g = await createGroup("Gone", "");
  const loose = await saveNewJournal(newJournal("loose", "music"));
  const x = await saveNewJournal(newJournal("x", "music"));
  const y = await saveNewJournal(newJournal("y", "music"));
  await saveLayout({ groups: [g.id], lists: { [g.id]: [x.id, y.id], [UNGROUPED]: [loose.id] } });

  await deleteGroup(g.id);
  assert.deepEqual(await listGroups(), []);
  const board = await loadBoard();
  assert.deepEqual(ids(board.journals), [x.id, y.id, loose.id]);
  assert.ok(board.journals.every((j) => j.groupId === null));
  for (const j of [loose, x, y]) await deleteJournal(j.id);
});

test("a journal whose group has gone shows as Ungrouped", () => {
  const j = { id: "j", groupId: "missing", order: 0 } as never;
  assert.deepEqual(buildLayout([], [j]).lists[UNGROUPED], ["j"]);
});

test("saving a journal's own edits keeps its group and place", async () => {
  const g = await createGroup("Keep", "");
  const j = await saveNewJournal(newJournal("keep", "music"));
  await moveJournalToGroup(j.id, g.id);
  const loaded = (await loadJournal(j.id))!;
  await saveJournal({ ...loaded, reflection: "edited" });
  assert.equal((await loadJournal(j.id))!.groupId, g.id);
  await deleteJournal(j.id);
  await deleteGroup(g.id);
});

test("a file's group and place are dropped on import, and older and newer files still read", async () => {
  const j = { ...newJournal("From elsewhere", "visual"), groupId: "someone-elses", order: 7 };
  const file = packJournal(j, new Map(), null);
  const read = await readJournalFile(file);
  assert.equal(read.journal.name, "From elsewhere"); // the new fields don't make validation choke
  const saved = await saveNewJournal({ ...read.journal, id: crypto.randomUUID() });
  assert.equal(saved.groupId, null);
  assert.notEqual(saved.order, 7);

  const { groupId: _g, order: _o, ...legacy } = j;
  void _g; void _o;
  assert.equal((await readJournalFile(packJournal(legacy, new Map(), null))).journal.name, "From elsewhere");
  assert.equal(JOURNAL_FORMAT, "creative-journal");
  assert.equal(JOURNAL_VERSION, 1);
  await deleteJournal(saved.id);
});

import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { getDb, saveProject, loadProject, type Project } from "../src/lib/db.ts";
import { newJournal, type Journal } from "../src/lib/journal.ts";
import { deleteJournal, getFile, listFiles, loadJournal, putFile, saveJournal, saveNewJournal } from "../src/lib/journalDb.ts";
import { createGroup, deleteGroup, listGroups, moveJournalToGroup, saveLayout, updateGroup } from "../src/lib/journalGroups.ts";
import { applyLibrary, readLibrary } from "../src/lib/libraryStore.ts";
import { onLocalChange, onRemoteApplied, registerEditor } from "../src/lib/libraryEvents.ts";

const clear = async () => {
  const d = await getDb();
  for (const store of ["journals", "groups", "files", "projects", "audio"] as const) await d.clear(store);
};

test("readLibrary gives a text-only copy: files are marked, ids are keys", async () => {
  await clear();
  const j = await saveNewJournal({ ...newJournal("A", "music", 1), draft: { name: "d.wav", size: 3, type: "audio/wav", addedAt: 5, sessionId: "s1" } });
  const g = await createGroup("G", "");
  const lib = await readLibrary();
  assert.deepEqual(Object.keys(lib.journals), [j.id]);
  assert.deepEqual(Object.keys(lib.groups), [g.id]);
  assert.equal(lib.journals[j.id].draft?.fileElsewhere, true);
  assert.equal(lib.journals[j.id].draft?.sessionId, undefined);
  // Round trip: applying what we just read changes nothing.
  const res = await applyLibrary(lib);
  assert.deepEqual(res, { applied: true, changedIds: [], groupsChanged: false });
  assert.deepEqual(await loadJournal(j.id), j);
});

test("apply adds, edits and deletes journals and groups, and announces it", async () => {
  await clear();
  const keep = await saveNewJournal(newJournal("keep", "music", 1));
  const edit = await saveNewJournal(newJournal("edit", "music", 1));
  const drop = await saveNewJournal(newJournal("drop", "music", 1));
  await putFile(drop.id, "final", new Blob(["x"]));
  const g1 = await createGroup("old group", "");
  const g2 = await createGroup("gone group", "");

  const merged = await readLibrary();
  const added: Journal = { ...newJournal("added", "software", 9), id: "added-1" };
  merged.journals[added.id] = added;
  merged.journals[edit.id] = { ...merged.journals[edit.id], name: "edited" };
  delete merged.journals[drop.id];
  merged.groups[g1.id] = { ...merged.groups[g1.id], name: "renamed" };
  delete merged.groups[g2.id];

  const seen: [string[], boolean][] = [];
  const off = onRemoteApplied((ids, groups) => seen.push([[...ids], groups]));
  const res = await applyLibrary(merged);
  off();

  assert.equal(res.applied, true);
  assert.deepEqual([...res.changedIds].sort(), ["added-1", drop.id, edit.id].sort());
  assert.equal(res.groupsChanged, true);
  assert.equal(seen.length, 1);
  assert.equal((await loadJournal(edit.id))?.name, "edited");
  assert.equal((await loadJournal("added-1"))?.name, "added");
  assert.equal(await loadJournal(drop.id), null);
  assert.equal(await getFile(drop.id, "final"), null);
  assert.ok(await loadJournal(keep.id));
  assert.deepEqual((await listGroups()).map((g) => g.name), ["renamed"]);
});

test("a deleted music journal takes its audio session with it", async () => {
  await clear();
  const analysis = { version: 1 as const, sampleRate: 48000, duration: 1, channels: 2, sliceSeconds: 0.01, loud: new Float32Array([0]), lo: new Float32Array([0]), mid: new Float32Array([0]), hi: new Float32Array([0]), shortTerm: new Float32Array([0]), integrated: -14, maxMomentary: -10, maxShortTerm: -12, samplePeakDb: -1 };
  const session: Project = { id: "sess", name: "s", createdAt: 1, updatedAt: 1, mix: analysis, notes: [], stems: [{ id: "a", name: "mix", fileName: "a.wav", kind: "other", order: 0, channels: 2, analysis, muted: false, soloed: false, volumeDb: 0 }] };
  await saveProject(session, new Map([["a", new Blob(["abc"])]]));
  const j = await saveNewJournal({ ...newJournal("m", "music", 1), draft: { name: "a.wav", size: 3, type: "audio/wav", addedAt: 2, sessionId: "sess" } });
  const merged = await readLibrary();
  delete merged.journals[j.id];
  await applyLibrary(merged);
  assert.equal(await loadJournal(j.id), null);
  assert.equal(await loadProject("sess"), null);
});

test("local files are never clobbered: flags clear where we hold the file, stay where we don't", async () => {
  await clear();
  const base = newJournal("files", "music", 1);
  const j = await saveNewJournal({
    ...base,
    taste: [
      { id: "t1", kind: "image", title: "mine", note: "", createdAt: 1 },
      { id: "t2", kind: "image", title: "theirs", note: "", createdAt: 1, fileElsewhere: true },
    ],
    draft: { name: "d.wav", size: 10, type: "audio/wav", addedAt: 7, sessionId: "sess" },
    final: { name: "f.wav", size: 20, type: "audio/wav", addedAt: 8 },
  });
  await putFile(j.id, "taste/t1", new Blob(["img"]));
  await putFile(j.id, "final", new Blob(["fin"]));

  const merged = await readLibrary();
  // The other device edits text and replaces the final with a different file.
  merged.journals[j.id] = { ...merged.journals[j.id], reflection: "remote words", final: { name: "f2.wav", size: 99, type: "audio/wav", addedAt: 9, fileElsewhere: true } };
  const res = await applyLibrary(merged);
  assert.deepEqual(res.changedIds, [j.id]);

  const after = (await loadJournal(j.id))!;
  assert.equal(after.reflection, "remote words");
  assert.equal(after.taste[0].fileElsewhere, undefined, "we hold t1's file");
  assert.equal(after.taste[1].fileElsewhere, true, "we never had t2's");
  assert.deepEqual(after.draft, j.draft, "same name, size and date keeps our FileRef with its session");
  assert.equal(after.final?.fileElsewhere, true, "replaced final is theirs now");
  assert.ok(await getFile(j.id, "taste/t1"), "our image stays");
  assert.ok(await getFile(j.id, "final"), "bytes are only deleted with the whole journal, never for a remote ref change");
  assert.deepEqual([...(await listFiles(j.id)).keys()].sort(), ["final", "taste/t1"]);
});

test("apply refuses and writes nothing when the library changed since it was read", async () => {
  await clear();
  const j = await saveNewJournal(newJournal("first", "music", 1));
  const read = await readLibrary();
  const merged = structuredClone(read);
  merged.journals[j.id] = { ...merged.journals[j.id], name: "remote" };
  // A local write lands between the read and the apply.
  await saveJournal({ ...j, name: "typed meanwhile" });
  const res = await applyLibrary(merged, read);
  assert.deepEqual(res, { applied: false, changed: true, changedIds: [], groupsChanged: false });
  assert.equal((await loadJournal(j.id))?.name, "typed meanwhile");
  assert.equal((await applyLibrary(merged, await readLibrary())).applied, true);
});

test("a remote draft change keeps the local audio session", async () => {
  await clear();
  const session: Project = { id: "sess", name: "s", createdAt: 1, updatedAt: 1, mix: null as never, notes: [], stems: [] };
  await saveProject(session, new Map());
  const j = await saveNewJournal({ ...newJournal("m", "music", 1), draft: { name: "a.wav", size: 3, type: "audio/wav", addedAt: 2, sessionId: "sess" } });
  const merged = await readLibrary();
  merged.journals[j.id] = { ...merged.journals[j.id], draft: { name: "b.wav", size: 4, type: "audio/wav", addedAt: 3, fileElsewhere: true } };
  await applyLibrary(merged);
  assert.ok(await loadProject("sess"));
});

test("an open editor with unsaved changes blocks apply and nothing is written", async () => {
  await clear();
  const j = await saveNewJournal(newJournal("busy", "music", 1));
  const other = await saveNewJournal(newJournal("other", "music", 1));
  const merged = await readLibrary();
  merged.journals[j.id] = { ...merged.journals[j.id], name: "remote name" };
  merged.journals[other.id] = { ...merged.journals[other.id], name: "other remote" };

  let dirty = true;
  const off = registerEditor(j.id, { isDirty: () => dirty, flush: async () => {} });
  const blocked = await applyLibrary(merged);
  assert.deepEqual(blocked, { applied: false, changedIds: [], groupsChanged: false });
  assert.equal((await loadJournal(j.id))?.name, "busy");
  assert.equal((await loadJournal(other.id))?.name, "other", "all or nothing");

  // A dirty editor for a journal that isn't changing does not block.
  const unrelated = registerEditor("somewhere-else", { isDirty: () => true, flush: async () => {} });
  dirty = false;
  assert.equal((await applyLibrary(merged)).applied, true);
  unrelated();
  off();
  assert.equal((await loadJournal(j.id))?.name, "remote name");
});

test("localChanged fires after every writer, and applyLibrary does not fire it", async () => {
  await clear();
  let n = 0;
  const off = onLocalChange(() => n++);
  const step = async (label: string, fn: () => Promise<unknown>) => {
    const before = n;
    await fn();
    assert.equal(n, before + 1, label);
  };
  let j!: Journal;
  await step("saveNewJournal", async () => void (j = await saveNewJournal(newJournal("w", "music", 1))));
  await step("saveJournal", () => saveJournal({ ...j, name: "w2" }));
  const g = await createGroup("g", "");
  await step("createGroup", () => createGroup("g2", ""));
  await step("updateGroup", () => updateGroup(g.id, { name: "n", description: "" }));
  await step("moveJournalToGroup", () => moveJournalToGroup(j.id, g.id));
  await step("saveLayout", () => saveLayout({ groups: [g.id], lists: { [g.id]: [j.id] } }));
  await step("deleteGroup", () => deleteGroup(g.id));
  await step("deleteJournal", () => deleteJournal(j.id));

  const before = n;
  const lib = await readLibrary();
  lib.journals["x"] = { ...newJournal("x", "music", 1), id: "x" };
  await applyLibrary(lib);
  assert.equal(n, before, "remote changes are not local changes");
  off();
});

import { newLayer, newSketch, sketchSlot } from "../src/lib/journal.ts";

const sketchJournal = async () => {
  const k = { ...newSketch("idea", 1), layers: [{ ...newLayer("bass", 1), id: "l1" }, { ...newLayer("lead", 1), id: "l2" }] };
  const j = await saveNewJournal({ ...newJournal("S", "music", 1), sketches: [k] });
  await putFile(j.id, sketchSlot(k.id, "l1"), new Blob(["one"]));
  await putFile(j.id, sketchSlot(k.id, "l2"), new Blob(["two"]));
  return { j, k };
};

test("readLibrary marks sketch layers elsewhere, and applying it back changes nothing", async () => {
  await clear();
  const { j } = await sketchJournal();
  const lib = await readLibrary();
  assert.deepEqual(lib.journals[j.id].sketches?.[0].layers.map((l) => l.fileElsewhere), [true, true]);
  assert.deepEqual(await applyLibrary(lib, lib), { applied: true, changedIds: [], groupsChanged: false });
  assert.deepEqual(await loadJournal(j.id), j, "we hold the audio, so the flags stay off");
});

test("a layer deleted remotely leaves our audio bytes behind", async () => {
  await clear();
  const { j, k } = await sketchJournal();
  const merged = await readLibrary();
  merged.journals[j.id].sketches![0].layers = merged.journals[j.id].sketches![0].layers.filter((l) => l.id !== "l2");
  assert.equal((await applyLibrary(merged)).applied, true);
  assert.deepEqual((await loadJournal(j.id))?.sketches?.[0].layers.map((l) => l.id), ["l1"]);
  assert.ok(await getFile(j.id, sketchSlot(k.id, "l2")), "bytes are never deleted for a remote change");
  assert.ok(await getFile(j.id, sketchSlot(k.id, "l1")));
});

test("deleting the whole journal removes every sketch audio slot", async () => {
  await clear();
  const { j } = await sketchJournal();
  const other = await saveNewJournal(newJournal("other", "music", 1));
  await putFile(other.id, "final", new Blob(["x"]));
  const merged = await readLibrary();
  delete merged.journals[j.id];
  assert.equal((await applyLibrary(merged)).applied, true);
  assert.deepEqual([...(await listFiles(j.id)).keys()], []);
  assert.deepEqual([...(await listFiles(other.id)).keys()], ["final"]);
});

import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDB } from "idb";
import { DB_NAME, listProjects, loadProject, type Project } from "../src/lib/db.ts";
import { deleteJournal, getFile, listFiles, listJournals, loadJournal, putFile, saveJournal } from "../src/lib/journalDb.ts";
import { newJournal } from "../src/lib/journal.ts";

const analysis = {
  version: 1 as const, sampleRate: 48000, duration: 5, channels: 2, sliceSeconds: 0.01,
  loud: new Float32Array([-20]), lo: new Float32Array([0.1]), mid: new Float32Array([0.1]), hi: new Float32Array([0.1]),
  shortTerm: new Float32Array([-19]), integrated: -14, maxMomentary: -10, maxShortTerm: -12, samplePeakDb: -0.3,
};
const session: Project = {
  id: "s1", name: "old", createdAt: 1, updatedAt: 2, mix: analysis, notes: [],
  stems: [{ id: "a", name: "mix", fileName: "a.wav", kind: "other", order: 0, channels: 2, analysis, muted: false, soloed: false, volumeDb: 0 }],
};

// Must run first: it seeds the database as version 2 before anything opens it.
test("a v2 database with sessions upgrades to v3 and the sessions still open", async () => {
  const v2 = await openDB(DB_NAME, 2, {
    upgrade(d) {
      const projects = d.createObjectStore("projects", { keyPath: "id" });
      projects.createIndex("updatedAt", "updatedAt");
      d.createObjectStore("audio");
    },
  });
  await v2.put("projects", session);
  await v2.put("audio", new Blob(["abc"]), "s1/a");
  v2.close();

  assert.deepEqual(await listJournals(), []);
  assert.equal((await listProjects())[0].id, "s1");
  assert.equal((await loadProject("s1"))?.audio.get("a")?.size, 3);
});

test("journals round-trip and a missing one is null", async () => {
  const j = newJournal("Night drive", "music", 5);
  await saveJournal(j);
  assert.deepEqual(await loadJournal(j.id), j);
  assert.equal(await loadJournal("missing"), null);
});

test("listJournals is newest first and sums file sizes", async () => {
  const a = newJournal("a", "other", 10);
  const b = { ...newJournal("b", "other", 10), updatedAt: 20 };
  await saveJournal(a);
  await saveJournal(b);
  await putFile(a.id, "draft", new Blob(["12345"]));
  await putFile(a.id, "taste/x", new Blob(["12"]));
  const list = await listJournals();
  const names = list.map((s) => s.name);
  assert.ok(names.indexOf("b") < names.indexOf("a"));
  assert.equal(list.find((s) => s.id === a.id)?.size, 7);
});

test("files round-trip; deleteJournal removes its files and its audio session only", async () => {
  const keep = newJournal("keep", "other");
  const gone = { ...newJournal("gone", "music"), draft: { name: "x.wav", size: 3, type: "audio/wav", addedAt: 1, sessionId: "s1" } };
  await saveJournal(keep);
  await saveJournal(gone);
  await putFile(keep.id, "draft", new Blob(["k"]));
  await putFile(gone.id, "final", new Blob(["g"]));
  assert.equal((await getFile(gone.id, "final"))?.size, 1);

  await deleteJournal(gone.id);
  assert.equal(await loadJournal(gone.id), null);
  assert.equal(await getFile(gone.id, "final"), null);
  assert.equal(await loadProject("s1"), null);
  assert.ok(await loadJournal(keep.id));
  assert.equal((await getFile(keep.id, "draft"))?.size, 1);
});

test("downloaded picture copies stay out of listFiles but go with the journal", async () => {
  const j = newJournal("synced", "visual");
  await saveJournal(j);
  await putFile(j.id, "synced/taste/a@", new Blob(["copy"]));
  await putFile(j.id, "taste/b", new Blob(["own"]));
  assert.deepEqual([...(await listFiles(j.id)).keys()], ["taste/b"]);
  assert.equal((await getFile(j.id, "synced/taste/a@"))?.size, 4);

  await deleteJournal(j.id);
  assert.equal(await getFile(j.id, "synced/taste/a@"), null);
  assert.equal(await getFile(j.id, "taste/b"), null);
});

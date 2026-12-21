import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { openDB } from "idb";
import { DB_NAME, DB_VERSION, deleteProject, listProjects, loadProject, openStemNotesDB, saveProject, type Project } from "../src/lib/db.ts";
import { clearSyncState, getSyncState, saveSyncState } from "../src/lib/syncState.ts";
import { emptyLibrary } from "../src/lib/library.ts";

const fakeAnalysis = (duration: number, channels: number) => ({
  version: 1 as const,
  sampleRate: 48000,
  duration,
  channels,
  sliceSeconds: 0.01,
  loud: new Float32Array([-20, -18]),
  lo: new Float32Array([0.1, 0.2]),
  mid: new Float32Array([0.1, 0.2]),
  hi: new Float32Array([0.1, 0.2]),
  shortTerm: new Float32Array([-19]),
  integrated: -14.2,
  maxMomentary: -10,
  maxShortTerm: -12,
  samplePeakDb: -0.3,
});

test("v1 projects migrate to one-stem v2 projects, notes and audio intact", async () => {
  // Seed a Phase 1 database exactly as the Phase 1 build created it.
  const v1 = await openDB(DB_NAME, 1, {
    upgrade(d) {
      const projects = d.createObjectStore("projects", { keyPath: "id" });
      projects.createIndex("updatedAt", "updatedAt");
      d.createObjectStore("audio");
    },
  });
  const audioBytes = new Uint8Array([1, 2, 3, 4, 5]);
  await v1.put("projects", {
    id: "p1",
    name: "old song",
    fileName: "Old Song.wav",
    createdAt: 1,
    updatedAt: 2,
    analysis: fakeAnalysis(123.4, 2),
    notes: [
      { id: "n1", start: 1, end: null, text: "kick too loud", resolved: false, createdAt: 3 },
      { id: "n2", start: 5, end: 8, text: "nice", resolved: true, createdAt: 4 },
    ],
  });
  await v1.put("audio", new Blob([audioBytes], { type: "audio/wav" }), "p1");
  v1.close();

  const loaded = await loadProject("p1");
  assert.ok(loaded, "project loads after migration");
  const { project, audio } = loaded;
  assert.equal(project.name, "old song");
  assert.equal(project.createdAt, 1);
  assert.equal(project.updatedAt, 2);
  assert.equal(project.stems.length, 1);
  const [stem] = project.stems;
  assert.equal(stem.name, "mix");
  assert.equal(stem.fileName, "Old Song.wav");
  assert.equal(stem.kind, "other");
  assert.equal(stem.order, 0);
  assert.equal(stem.channels, 2);
  assert.equal(stem.muted, false);
  assert.equal(stem.soloed, false);
  assert.equal(stem.volumeDb, 0);
  assert.equal(stem.analysis.duration, 123.4);
  assert.equal(project.mix.integrated, -14.2);
  assert.ok(!("fileName" in project), "fileName removed");
  assert.ok(!("analysis" in project), "analysis removed");
  assert.deepEqual(project.notes.map((n) => [n.id, n.text, n.stemId, n.resolved]), [
    ["n1", "kick too loud", null, false],
    ["n2", "nice", null, true],
  ]);

  // The blob moved to `${projectId}/${stemId}` and the old key is gone.
  const blob = audio.get(stem.id);
  assert.ok(blob);
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), audioBytes);
  const raw = await openDB(DB_NAME);
  assert.equal(raw.version, DB_VERSION);
  assert.equal(await raw.get("audio", "p1"), undefined);
  assert.ok(await raw.get("audio", `p1/${stem.id}`));
  raw.close();

  const list = await listProjects();
  assert.equal(list[0].stemCount, 1);
  assert.equal(list[0].size, audioBytes.length);
  assert.equal(list[0].duration, 123.4);
});

test("multi-stem save, load and delete by key range", async () => {
  const p: Project = {
    id: "p2",
    name: "new",
    createdAt: 10,
    updatedAt: 11,
    mix: fakeAnalysis(10, 2),
    notes: [],
    stems: ["a", "b"].map((id, order) => ({
      id, name: id, fileName: `${id}.wav`, kind: "other" as const, order, channels: 2 as const,
      analysis: fakeAnalysis(10, 2), muted: false, soloed: false, volumeDb: 0,
    })),
  };
  await saveProject(p, new Map([["a", new Blob(["aa"])], ["b", new Blob(["bbb"])]]));
  const loaded = await loadProject("p2");
  assert.deepEqual([...(loaded?.audio.keys() ?? [])].sort(), ["a", "b"]);
  assert.equal((await listProjects()).find((x) => x.id === "p2")?.size, 5);

  await deleteProject("p2");
  assert.equal(await loadProject("p2"), null);
  // The migrated project's audio is untouched by the range delete.
  assert.ok(await loadProject("p1"));
});

test("a v4 database upgrades to v5: journals, groups and projects survive and syncState exists", async () => {
  // Drop the database the tests above made (the open handle closes itself when asked to let go), then seed a v4 one.
  await new Promise<void>((resolve, reject) => {
    const r = indexedDB.deleteDatabase(DB_NAME);
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
  });
  const v4 = await openDB(DB_NAME, 4, {
    upgrade(d) {
      d.createObjectStore("projects", { keyPath: "id" }).createIndex("updatedAt", "updatedAt");
      d.createObjectStore("audio");
      d.createObjectStore("journals", { keyPath: "id" }).createIndex("updatedAt", "updatedAt");
      d.createObjectStore("files");
      d.createObjectStore("groups", { keyPath: "id" });
    },
  });
  await v4.put("journals", { id: "j1", name: "kept" });
  await v4.put("groups", { id: "g1", name: "group kept" });
  await v4.put("projects", { id: "p9", name: "project kept" });
  v4.close();

  const raw = await openStemNotesDB();
  assert.equal(raw.version, 5);
  assert.ok(raw.objectStoreNames.contains("syncState"));
  assert.equal(((await raw.get("journals", "j1")) as { name: string }).name, "kept");
  assert.equal(((await raw.get("groups", "g1")) as { name: string }).name, "group kept");
  assert.equal(((await raw.get("projects", "p9")) as { name: string }).name, "project kept");
  raw.close();
});

test("syncState round trip: absent, saved, overwritten, cleared", async () => {
  assert.equal(await getSyncState(), null);
  await saveSyncState({ key: "k1", version: 0, base: null });
  assert.deepEqual(await getSyncState(), { key: "k1", version: 0, base: null });
  const base = emptyLibrary();
  await saveSyncState({ key: "k1", version: 3, base });
  assert.deepEqual(await getSyncState(), { key: "k1", version: 3, base });
  await clearSyncState();
  assert.equal(await getSyncState(), null);
});

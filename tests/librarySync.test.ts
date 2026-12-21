import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleLive, memoryStore, SYNC_LIMITS, SYNC_MAX_BLOB_CHARS, type LiveStore } from "../src/lib/liveServer.ts";
import { newSyncKey, syncKeys } from "../src/lib/live.ts";
import { emptyLibrary, toLibrary, type LibraryDoc } from "../src/lib/library.ts";
import { newJournal } from "../src/lib/journal.ts";
import { LibrarySync, LibrarySyncEndedError, startLibrarySync, stopLibrarySync, syncLibraryOnce, type LibraryPort, type StatePort } from "../src/lib/librarySync.ts";
import { getSyncState, saveSyncState } from "../src/lib/syncState.ts";
import { onSyncStateChange } from "../src/lib/libraryEvents.ts";
import { getDb } from "../src/lib/db.ts";
import { loadJournal, saveNewJournal } from "../src/lib/journalDb.ts";
import type { SyncState } from "../src/lib/syncState.ts";

// A fake server: the real request handler over the memory store, behind a fetch-shaped function.
function server(store: LiveStore = memoryStore()) {
  const log: { method: string; body?: string }[] = [];
  const state = { down: false, conflicts: 0 };
  const fetchFn = (async (input: string, init: RequestInit = {}) => {
    if (state.down) throw new TypeError("fetch failed");
    const u = new URL(input, "http://x");
    const method = init.method ?? "GET";
    log.push({ method, body: init.body as string | undefined });
    if (method === "PUT" && state.conflicts > 0) {
      state.conflicts--;
      // Someone else writes first, so this request really is stale.
      const room = u.pathname.split("/").pop()!;
      const r = await store.get(room);
      if (r) await store.put(room, r.tokenHash, r.version, r.blob, null);
    }
    const res = await handleLive(
      store,
      {
        method,
        room: u.pathname.split("/").pop()!,
        have: u.searchParams.get("v"),
        authorization: new Headers(init.headers).get("authorization"),
        body: async () => JSON.parse(init.body as string),
        address: "test",
      },
      SYNC_LIMITS,
    );
    return new Response(res.json === undefined ? null : JSON.stringify(res.json), { status: res.status });
  }) as unknown as typeof fetch;
  return { store, fetch: fetchFn, log, state };
}

// A device that keeps its library and sync record in memory.
function device(key: string, fetchFn: typeof fetch, docs: LibraryDoc = emptyLibrary()) {
  const d = { doc: docs, dirty: false, saved: null as SyncState | null, applies: 0 };
  d.saved = { key, version: 0, base: null };
  const port: LibraryPort = {
    flush: async () => {},
    read: async () => structuredClone(d.doc),
    apply: async (merged) => {
      if (d.dirty) return { applied: false };
      d.doc = structuredClone(merged);
      d.applies++;
      return { applied: true };
    },
  };
  const state: StatePort = { get: async () => d.saved, save: async (s) => void (d.saved = s) };
  const sync = () => syncLibraryOnce({ keys: syncKeys(key), fetch: fetchFn, port, state });
  return { d, sync, port, state };
}

const journal = (name: string, id: string, now = 1) => ({ ...newJournal(name, "music", now), id });
const lib = (...js: ReturnType<typeof journal>[]) => toLibrary(js, []);

test("first send creates the room; a second device joins and gets the journals", async () => {
  const s = server();
  const key = newSyncKey();
  const a = device(key, s.fetch, lib(journal("one", "j1")));
  assert.equal((await a.sync()).kind, "synced");
  assert.equal(a.d.saved?.version, 1);
  assert.deepEqual(Object.keys(a.d.saved!.base!.journals), ["j1"]);

  const b = device(key, s.fetch);
  assert.equal((await b.sync()).kind, "synced");
  assert.equal(b.d.doc.journals.j1.name, "one");
  assert.equal(b.d.saved?.version, 1);
  // Nothing more to say: no extra write.
  const writes = s.log.filter((l) => l.method === "PUT").length;
  await b.sync();
  assert.equal(s.log.filter((l) => l.method === "PUT").length, writes);
});

test("an edit on one device arrives on the other, and a deletion too", async () => {
  const s = server();
  const key = newSyncKey();
  const a = device(key, s.fetch, lib(journal("one", "j1"), journal("two", "j2")));
  const b = device(key, s.fetch);
  await a.sync();
  await b.sync();

  a.d.doc.journals.j1 = { ...a.d.doc.journals.j1, name: "edited", updatedAt: 50 };
  delete a.d.doc.journals.j2;
  await a.sync();
  await b.sync();
  assert.equal(b.d.doc.journals.j1.name, "edited");
  assert.equal(b.d.doc.journals.j2, undefined);
  assert.equal(b.d.saved?.version, 2);
});

test("the server only ever sees ciphertext", async () => {
  const s = server();
  const a = device(newSyncKey(), s.fetch, lib(journal("secret title", "j1")));
  await a.sync();
  const put = s.log.find((l) => l.method === "PUT")!;
  assert.ok(!put.body!.includes("secret"));
});

test("offline keeps local work, then catches up on reconnect", async () => {
  const s = server();
  const a = device(newSyncKey(), s.fetch, lib(journal("one", "j1")));
  s.state.down = true;
  await assert.rejects(a.sync(), TypeError);
  assert.equal(a.d.saved?.version, 0);
  s.state.down = false;
  assert.equal((await a.sync()).kind, "synced");
  assert.equal(a.d.saved?.version, 1);
});

test("a 409 is merged and retried", async () => {
  const s = server();
  const key = newSyncKey();
  const a = device(key, s.fetch, lib(journal("one", "j1")));
  const b = device(key, s.fetch);
  await a.sync();
  await b.sync();
  b.d.doc.journals.j3 = journal("three", "j3") as never;
  s.state.conflicts = 1;
  const before = s.log.filter((l) => l.method === "PUT").length;
  assert.equal((await b.sync()).kind, "synced");
  // The stale write was refused once, then a retry won.
  assert.equal(s.log.filter((l) => l.method === "PUT").length - before, 2);
  await a.sync();
  assert.ok(a.d.doc.journals.j3);
});

test("too many conflicts in a row gives up for now", async () => {
  const s = server();
  const a = device(newSyncKey(), s.fetch, lib(journal("one", "j1")));
  await a.sync();
  a.d.doc.journals.j2 = journal("two", "j2") as never;
  s.state.conflicts = 10;
  assert.equal((await a.sync()).kind, "busy");
});

test("a dirty editor blocks applying remote changes, so the caller retries", async () => {
  const s = server();
  const key = newSyncKey();
  const a = device(key, s.fetch, lib(journal("one", "j1")));
  const b = device(key, s.fetch);
  await a.sync();
  b.d.dirty = true;
  assert.equal((await b.sync()).kind, "blocked");
  assert.equal(b.d.saved?.version, 0);
  b.d.dirty = false;
  assert.equal((await b.sync()).kind, "synced");
  assert.ok(b.d.doc.journals.j1);
});

test("too big: the server's own message comes through", async () => {
  const s = server();
  const big = journal("big", "j1");
  big.reflection = "x".repeat(SYNC_MAX_BLOB_CHARS);
  const a = device(newSyncKey(), s.fetch, lib(big));
  await assert.rejects(a.sync(), /too big to sync/);
});

test("a stopped room ends sync on a device that had a version", async () => {
  const s = server();
  const key = newSyncKey();
  const a = device(key, s.fetch, lib(journal("one", "j1")));
  await a.sync();
  const k = syncKeys(key);
  await s.fetch(`/api/sync/${k.room}`, { method: "DELETE", headers: { authorization: `Bearer ${k.writeToken}` } });
  await assert.rejects(a.sync(), LibrarySyncEndedError);
  // A device that never had a version just starts the room again.
  const fresh = device(key, s.fetch, lib(journal("one", "j1")));
  assert.equal((await fresh.sync()).kind, "synced");
});

test("LibrarySync reports status and syncs after a local change", async () => {
  const s = server();
  const key = newSyncKey();
  const a = device(key, s.fetch, lib(journal("one", "j1")));
  const seen: string[] = [];
  const ls = new LibrarySync(key, (st) => seen.push(st.kind), { fetch: s.fetch, port: a.port, state: a.state, pollMs: 20 });
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(seen.includes("synced"));
  s.state.down = true;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(seen.at(-1), "offline");
  s.state.down = false;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(seen.at(-1), "synced");
  // Stopping the room elsewhere ends it here.
  const k = syncKeys(key);
  await s.fetch(`/api/sync/${k.room}`, { method: "DELETE", headers: { authorization: `Bearer ${k.writeToken}` } });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(seen.at(-1), "ended");
  ls.stop();
});

test("startLibrarySync and stopLibrarySync write and clear the record, tell listeners, and delete the room", async () => {
  const d = await getDb();
  await d.clear("syncState");
  const s = server();
  const key = newSyncKey();
  let fired = 0;
  const off = onSyncStateChange(() => fired++);
  await startLibrarySync(key);
  assert.deepEqual(await getSyncState(), { key, version: 0, base: null });
  // Starting again with the same key keeps progress.
  await saveSyncState({ key, version: 3, base: null });
  await startLibrarySync(key);
  assert.equal((await getSyncState())?.version, 3);

  const k = syncKeys(key);
  await s.store.put(k.room, (await import("../src/lib/liveServer.ts")).hashToken(k.writeToken), 0, "abc", null);
  await stopLibrarySync(s.fetch);
  off();
  assert.equal(await getSyncState(), null);
  assert.equal(await s.store.get(k.room), null);
  assert.equal(fired, 3);
});

test("the real store works as the port", async () => {
  const d = await getDb();
  for (const st of ["journals", "groups", "files"] as const) await d.clear(st);
  await d.clear("syncState");
  const s = server();
  const key = newSyncKey();
  const j = await saveNewJournal(newJournal("real", "music", 1));
  await startLibrarySync(key);
  const ls = new LibrarySync(key, () => {}, { fetch: s.fetch, pollMs: 20 });
  await new Promise((r) => setTimeout(r, 100));
  ls.stop();
  assert.equal((await getSyncState())?.version, 1);
  assert.equal((await loadJournal(j.id))?.name, "real");
});

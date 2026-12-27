// Two tabs share one database but run their own sync loops. A tab still holding the old link must not act
// after sync was stopped or replaced in the other one.
import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleLive, memoryStore, SYNC_LIMITS } from "../src/lib/liveServer.ts";
import { newSyncKey, syncKeys } from "../src/lib/live.ts";
import { startLibrarySync, stopLibrarySync, syncLibraryOnce } from "../src/lib/librarySync.ts";
import { getSyncState } from "../src/lib/syncState.ts";
import { getDb } from "../src/lib/db.ts";
import { newJournal } from "../src/lib/journal.ts";
import { loadJournal, saveNewJournal } from "../src/lib/journalDb.ts";

const store = memoryStore();
let beforePut: (() => Promise<void>) | null = null;

const fetchFn = (async (input: string, init: RequestInit = {}) => {
  const u = new URL(input, "http://x");
  const method = init.method ?? "GET";
  if (method === "PUT" && beforePut) {
    const run = beforePut;
    beforePut = null;
    await run();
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

const tab = (key: string) => syncLibraryOnce({ keys: syncKeys(key), fetch: fetchFn });
const roomExists = async (key: string) => !!(await store.get(syncKeys(key).room));
const journal = (name: string, id: string) => ({ ...newJournal(name, "music", 1), id });

async function reset() {
  const d = await getDb();
  await Promise.all([d.clear("journals"), d.clear("groups"), d.clear("syncState")]);
}

test("a second tab does not recreate the server copy after sync is stopped", async () => {
  await reset();
  const key = newSyncKey();
  await saveNewJournal(journal("one", "j1"));
  await startLibrarySync(key);
  await tab(key);
  assert.equal(await roomExists(key), true);

  await stopLibrarySync(fetchFn); // in tab A
  await tab(key); // tab B polls again

  assert.equal(await roomExists(key), false);
  assert.equal(await getSyncState(), null);
});

test("a second tab on the old link does not delete journals after this device joins another link", async () => {
  await reset();
  const oldKey = newSyncKey();
  const newKey = newSyncKey();

  // Another device's library, under the new link.
  await saveNewJournal(journal("theirs", "j2"));
  await startLibrarySync(newKey);
  await tab(newKey);
  await reset();

  // This device, syncing on the old link. Three sends, so the two rooms are at different versions.
  await saveNewJournal(journal("mine", "j1"));
  await startLibrarySync(oldKey);
  await tab(oldKey);
  await saveNewJournal(journal("mine too", "j3"));
  await tab(oldKey);
  await saveNewJournal(journal("and mine", "j4"));
  await tab(oldKey);

  // Tab A joins the new link and syncs.
  await startLibrarySync(newKey);
  await tab(newKey);
  assert.ok(await loadJournal("j2"));

  await tab(oldKey); // tab B has not heard

  assert.ok(await loadJournal("j2"), "the joined journal is still here");
  assert.equal((await getSyncState())?.key, newKey, "the join is not undone");
});

test("sync stopped while a send is under way stays off", async () => {
  await reset();
  const key = newSyncKey();
  await saveNewJournal(journal("one", "j1"));
  await startLibrarySync(key);
  await tab(key);
  await saveNewJournal(journal("two", "j2"));
  // The send goes through, then sync is stopped before the answer is dealt with.
  const real = fetchFn;
  const stopAfterSend = (async (input: string, init: RequestInit = {}) => {
    const res = await real(input, init);
    if (init.method === "PUT") await stopLibrarySync(real);
    return res;
  }) as unknown as typeof fetch;
  await syncLibraryOnce({ keys: syncKeys(key), fetch: stopAfterSend });
  assert.equal(await getSyncState(), null);
  assert.equal(await roomExists(key), false);
});

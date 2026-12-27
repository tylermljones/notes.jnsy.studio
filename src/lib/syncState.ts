// Where journal sync is up to, kept in this browser. One record: absent means sync is off.
// `base` is the library both sides last agreed on, which lets the merge tell a deletion from "never had it".

import { getDb } from "./db.ts";
import type { LibraryDoc } from "./library.ts";

export type SyncState = { key: string; version: number; base: LibraryDoc | null };

const RECORD = "library";

export async function getSyncState(): Promise<SyncState | null> {
  return (await (await getDb()).get("syncState", RECORD)) ?? null;
}

export async function saveSyncState(state: SyncState): Promise<void> {
  await (await getDb()).put("syncState", state, RECORD);
}

export async function clearSyncState(): Promise<void> {
  await (await getDb()).delete("syncState", RECORD);
}

/** Save progress only if sync is still on with the same link: another tab may have stopped or replaced it. */
export async function saveSyncProgress(state: SyncState): Promise<void> {
  const tx = (await getDb()).transaction("syncState", "readwrite");
  if ((await tx.store.get(RECORD))?.key === state.key) await tx.store.put(state, RECORD);
  await tx.done;
}

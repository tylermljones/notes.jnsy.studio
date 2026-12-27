// The journal library as this browser stores it: read it out as one text-only document for syncing,
// and write a merged document back in without losing files that only exist here.

import { deleteProject, getDb } from "./db.ts";
import { isDemo } from "./demo.ts";
import type { Journal } from "./journal.ts";
import { fromLibrary, resolve, toLibrary, type LibraryDoc } from "./library.ts";
import { isEditorDirty, remoteApplied } from "./libraryEvents.ts";

export async function readLibrary(): Promise<LibraryDoc> {
  const d = await getDb();
  const tx = d.transaction(["journals", "groups"]);
  const [journals, groups] = await Promise.all([tx.objectStore("journals").getAll(), tx.objectStore("groups").getAll()]);
  await tx.done;
  // The example is this browser's own copy and never goes to another device.
  return toLibrary(journals.filter((j) => !isDemo(j)), groups);
}

// JSON.stringify depends on key order, so sort keys before comparing.
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
const same = (a: unknown, b: unknown) => canon(a) === canon(b);

export type ApplyResult = {
  /** False when nothing was written: an editor holds unsaved changes to an affected journal, or the library changed since it was read. */
  applied: boolean;
  /** With `applied: false`: the stored library no longer matched `expected`. */
  changed?: boolean;
  /** Journals added, changed or deleted. */
  changedIds: string[];
  groupsChanged: boolean;
};

/**
 * Make the stored library match `merged`. Writes go straight to the database, not through `saveJournal`,
 * so they don't count as local changes. Refuses (and writes nothing) if an open editor has unsaved edits
 * to a journal that would change, or if the stored library differs from `expected` (what the merge was
 * based on), or if sync is no longer on with `key`. Both checks run in the same transaction as the writes, so nothing can slip in between.
 */
export async function applyLibrary(merged: LibraryDoc, expected?: LibraryDoc, key?: string): Promise<ApplyResult> {
  const d = await getDb();
  const tx = d.transaction(["journals", "groups", "files", "syncState"], "readwrite");
  const journals = tx.objectStore("journals");
  const groups = tx.objectStore("groups");
  const files = tx.objectStore("files");
  const { journals: want, groups: wantGroups } = fromLibrary(merged);

  // Left out here too, or a merge that lacks the example would delete it.
  const local = new Map((await journals.getAll()).filter((j) => !isDemo(j)).map((j) => [j.id, j]));
  const localGroups = new Map((await groups.getAll()).map((g) => [g.id, g]));
  const wantIds = new Set(want.map((j) => j.id));

  if (expected && !same(toLibrary([...local.values()], [...localGroups.values()]), expected)) {
    tx.abort();
    await tx.done.catch(() => {});
    return { applied: false, changed: true, changedIds: [], groupsChanged: false };
  }

  // Checked in the same transaction: a merge made for one link must not land after another tab changed it.
  if (key !== undefined && (await tx.objectStore("syncState").get("library"))?.key !== key) {
    tx.abort();
    await tx.done.catch(() => {});
    return { applied: false, changed: true, changedIds: [], groupsChanged: false };
  }

  const puts: Journal[] = [];
  for (const m of want) {
    const l = local.get(m.id);
    const next = resolve(m, l);
    if (!l || !same(next, l)) puts.push(next);
  }
  const gone = [...local.values()].filter((j) => !wantIds.has(j.id));
  const changedIds = [...puts.map((j) => j.id), ...gone.map((j) => j.id)];

  if (changedIds.some(isEditorDirty)) {
    tx.abort();
    await tx.done.catch(() => {});
    return { applied: false, changedIds: [], groupsChanged: false };
  }

  const audioSessions: string[] = [];
  const fileKeys = await files.getAllKeys();
  const slotsOf = (id: string) => fileKeys.filter((k) => k.startsWith(`${id}/`));
  const work: Promise<unknown>[] = [tx.done];

  for (const j of gone) {
    for (const k of slotsOf(j.id)) work.push(files.delete(k));
    work.push(journals.delete(j.id));
    if (j.draft?.sessionId) audioSessions.push(j.draft.sessionId);
  }
  for (const j of puts) {
    // Local file bytes and audio sessions are only ever deleted with the whole journal: a remote change
    // to a draft or final ref must not destroy what this device holds.
    work.push(journals.put(j));
  }

  let groupsChanged = false;
  for (const g of wantGroups) {
    const l = localGroups.get(g.id);
    if (!l || !same(g, l)) {
      groupsChanged = true;
      work.push(groups.put(g));
    }
  }
  const wantGroupIds = new Set(wantGroups.map((g) => g.id));
  for (const id of localGroups.keys()) {
    if (!wantGroupIds.has(id)) {
      groupsChanged = true;
      work.push(groups.delete(id));
    }
  }

  await Promise.all(work);
  for (const s of audioSessions) await deleteProject(s);
  if (changedIds.length || groupsChanged) remoteApplied(changedIds, groupsChanged);
  return { applied: true, changedIds, groupsChanged };
}

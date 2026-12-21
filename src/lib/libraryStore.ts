// The journal library as this browser stores it: read it out as one text-only document for syncing,
// and write a merged document back in without losing files that only exist here.

import { deleteProject, getDb } from "./db.ts";
import type { Asset, FileRef, Journal, TasteItem } from "./journal.ts";
import { fromLibrary, toLibrary, type LibraryDoc } from "./library.ts";
import { isEditorDirty, remoteApplied } from "./libraryEvents.ts";

export async function readLibrary(): Promise<LibraryDoc> {
  const d = await getDb();
  const tx = d.transaction(["journals", "groups"]);
  const [journals, groups] = await Promise.all([tx.objectStore("journals").getAll(), tx.objectStore("groups").getAll()]);
  await tx.done;
  return toLibrary(journals, groups);
}

// JSON.stringify depends on key order, so sort keys before comparing.
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
const same = (a: unknown, b: unknown) => canon(a) === canon(b);

// The merged copy marks every file as living elsewhere. Where this device does hold the file, keep it that way.
const keepItem = (m: TasteItem, local: TasteItem[] | undefined): TasteItem => {
  const l = local?.find((x) => x.id === m.id);
  if (!m.fileElsewhere || !l || l.fileElsewhere) return m;
  const { fileElsewhere: _gone, ...rest } = m;
  return rest;
};
const keepAsset = (m: Asset, local: Asset[] | undefined): Asset => {
  const l = local?.find((x) => x.id === m.id);
  if (!m.fileElsewhere || !l || l.fileElsewhere) return m;
  const { fileElsewhere: _gone, ...rest } = m;
  return rest;
};
// Same name, size and date means the same file; a different one means the other device replaced it.
const keepRef = (m: FileRef | null, l: FileRef | null | undefined): FileRef | null =>
  m && l && !l.fileElsewhere && l.name === m.name && l.size === m.size && l.addedAt === m.addedAt ? l : m;

function resolve(m: Journal, l: Journal | undefined): Journal {
  if (!l) return m;
  return {
    ...m,
    taste: m.taste.map((t) => keepItem(t, l.taste)),
    assets: m.assets.map((a) => keepAsset(a, l.assets)),
    draft: keepRef(m.draft, l.draft),
    final: keepRef(m.final, l.final),
    ...(m.releaseItems ? { releaseItems: m.releaseItems.map((t) => keepItem(t, l.releaseItems)) } : {}),
  };
}

export type ApplyResult = {
  /** False when nothing was written because an editor holds unsaved changes to an affected journal. */
  applied: boolean;
  /** Journals added, changed or deleted. */
  changedIds: string[];
  groupsChanged: boolean;
};

/**
 * Make the stored library match `merged`. Writes go straight to the database, not through `saveJournal`,
 * so they don't count as local changes. Refuses (and writes nothing) if an open editor has unsaved edits
 * to a journal that would change.
 */
export async function applyLibrary(merged: LibraryDoc): Promise<ApplyResult> {
  const d = await getDb();
  const tx = d.transaction(["journals", "groups", "files"], "readwrite");
  const journals = tx.objectStore("journals");
  const groups = tx.objectStore("groups");
  const files = tx.objectStore("files");
  const { journals: want, groups: wantGroups } = fromLibrary(merged);

  const local = new Map((await journals.getAll()).map((j) => [j.id, j]));
  const localGroups = new Map((await groups.getAll()).map((g) => [g.id, g]));
  const wantIds = new Set(want.map((j) => j.id));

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
    const l = local.get(j.id);
    if (l) {
      // Drop files whose item or slot is gone from the new copy, and a draft or final the other device replaced.
      const ids = new Set([...j.taste, ...(j.releaseItems ?? []), ...j.assets].map((x) => x.id));
      for (const k of slotsOf(j.id)) {
        const slot = k.slice(j.id.length + 1);
        const stale = slot === "draft" ? !j.draft || j.draft.fileElsewhere : slot === "final" ? !j.final || j.final.fileElsewhere : !ids.has(slot.split("/").pop() ?? "");
        if (stale) work.push(files.delete(k));
      }
      if (l.draft?.sessionId && l.draft.sessionId !== j.draft?.sessionId) audioSessions.push(l.draft.sessionId);
    }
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

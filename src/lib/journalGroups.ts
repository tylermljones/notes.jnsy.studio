import { getDb } from "./db.ts";
import { UNGROUPED, type Layout } from "./journalBoard.ts";
import { localChanged } from "./libraryEvents.ts";
import { listJournals, type JournalSummary } from "./journalDb.ts";

export type Group = {
  id: string;
  name: string;
  description: string;
  /** Hand-picked place among the groups, lowest first. */
  order: number;
  createdAt: number;
  updatedAt: number;
};

export async function listGroups(): Promise<Group[]> {
  const all = await (await getDb()).getAll("groups");
  return all.sort((a, b) => a.order - b.order || b.createdAt - a.createdAt);
}

/** A new group goes to the top of the groups. */
export async function createGroup(name: string, description: string, now = Date.now()): Promise<Group> {
  const d = await getDb();
  const tx = d.transaction("groups", "readwrite");
  const all = await tx.store.getAll();
  const group: Group = {
    id: crypto.randomUUID(),
    name: name.trim() || "Untitled group",
    description: description.trim(),
    order: all.length ? Math.min(...all.map((g) => g.order)) - 1 : 0,
    createdAt: now,
    updatedAt: now,
  };
  await Promise.all([tx.store.put(group), tx.done]);
  localChanged();
  return group;
}

export async function updateGroup(id: string, changes: { name: string; description: string }, now = Date.now()): Promise<void> {
  const d = await getDb();
  const tx = d.transaction("groups", "readwrite");
  const g = await tx.store.get(id);
  if (g) await tx.store.put({ ...g, name: changes.name.trim() || g.name, description: changes.description.trim(), updatedAt: now });
  await tx.done;
  localChanged();
}

/** Delete a group. Its journals are kept: they move to the top of Ungrouped, in the order they had. */
export async function deleteGroup(id: string): Promise<void> {
  const d = await getDb();
  const tx = d.transaction(["groups", "journals"], "readwrite");
  const journals = await tx.objectStore("journals").getAll();
  const members = journals.filter((j) => j.groupId === id).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const loose = journals.filter((j) => !j.groupId && typeof j.order === "number").map((j) => j.order as number);
  const first = (loose.length ? Math.min(...loose) : 0) - members.length;
  await Promise.all([
    tx.objectStore("groups").delete(id),
    ...members.map((j, i) => tx.objectStore("journals").put({ ...j, groupId: null, order: first + i })),
    tx.done,
  ]);
  localChanged();
}

/** Put one journal at the top of a group, or of Ungrouped when `groupId` is null. Does not count as working on it. */
export async function moveJournalToGroup(journalId: string, groupId: string | null): Promise<void> {
  const d = await getDb();
  const tx = d.transaction("journals", "readwrite");
  const all = await tx.store.getAll();
  const j = all.find((x) => x.id === journalId);
  if (!j) return void (await tx.done);
  const there = all.filter((x) => x.id !== journalId && (x.groupId ?? null) === groupId && typeof x.order === "number").map((x) => x.order as number);
  await Promise.all([tx.store.put({ ...j, groupId, order: there.length ? Math.min(...there) - 1 : 0 }), tx.done]);
  localChanged();
}

/**
 * Save a whole arrangement at once: the order of the groups, and which journals are in each list and in what order.
 * One transaction, so a refresh never shows a half-finished move. Journal `updatedAt` is left alone.
 */
export async function saveLayout(layout: Layout): Promise<void> {
  const d = await getDb();
  const tx = d.transaction(["groups", "journals"], "readwrite");
  const groups = tx.objectStore("groups");
  const journals = tx.objectStore("journals");
  const work: Promise<unknown>[] = [tx.done];
  for (const [i, id] of layout.groups.entries()) {
    const g = await groups.get(id);
    if (g && g.order !== i) work.push(groups.put({ ...g, order: i }));
  }
  for (const [key, ids] of Object.entries(layout.lists)) {
    const groupId = key === UNGROUPED ? null : key;
    for (const [i, id] of ids.entries()) {
      const j = await journals.get(id);
      if (j && ((j.groupId ?? null) !== groupId || j.order !== i)) work.push(journals.put({ ...j, groupId, order: i }));
    }
  }
  await Promise.all(work);
  localChanged();
}

/**
 * Give journals made before groups existed a place, keeping today's newest-first order.
 * They go after anything already placed.
 */
async function placeOlderJournals(): Promise<void> {
  const d = await getDb();
  const tx = d.transaction("journals", "readwrite");
  const all = await tx.store.getAll();
  const old = all.filter((j) => typeof j.order !== "number").sort((a, b) => b.updatedAt - a.updatedAt);
  if (old.length) {
    const placed = all.filter((j) => typeof j.order === "number").map((j) => j.order as number);
    const start = placed.length ? Math.max(...placed) + 1 : 0;
    for (const [i, j] of old.entries()) await tx.store.put({ ...j, groupId: j.groupId ?? null, order: start + i });
  }
  await tx.done;
}

/** Everything the start screen needs. */
export async function loadBoard(): Promise<{ groups: Group[]; journals: JournalSummary[] }> {
  await placeOlderJournals();
  return { groups: await listGroups(), journals: await listJournals() };
}

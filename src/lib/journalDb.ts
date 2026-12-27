import { deleteProject, getDb } from "./db.ts";
import { localChanged } from "./libraryEvents.ts";
import { fileKey, type Journal, type JournalType, type StageId } from "./journal.ts";
import { mergeJournalCopies, sameJournal } from "./journalMerge.ts";
import { SYNCED_PREFIX } from "./pictures.ts";

export type JournalSummary = {
  id: string;
  name: string;
  type: JournalType;
  updatedAt: number;
  lastStage: StageId;
  size: number;
  groupId: string | null;
  order: number | null;
};

/** The browser has no room left for what we tried to save. */
export class StorageFullError extends Error {
  constructor() {
    super("Your browser has no room left. Export this journal or free some space.");
  }
}

async function guard<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof DOMException && e.name === "QuotaExceededError") throw new StorageFullError();
    throw e;
  }
}

// Every key that starts with `${journalId}/`. ￿ sorts after any character a UUID can contain.
const journalFileRange = (id: string) => IDBKeyRange.bound(`${id}/`, `${id}/￿`);

export const saveJournal = (j: Journal) =>
  guard(async () => {
    await (await getDb()).put("journals", j);
    localChanged();
  });

/**
 * Save the editor's copy, merging in anything stored since it was `loaded` (sync, or another tab) rather than
 * reverting it. One transaction, so nothing can land between the read and the write. Returns what was stored.
 */
export const saveEdited = (loaded: Journal | null, local: Journal) =>
  guard(async () => {
    const tx = (await getDb()).transaction("journals", "readwrite");
    const stored = await tx.store.get(local.id);
    const next = stored && loaded && !sameJournal(stored, loaded) ? mergeJournalCopies(loaded, local, stored) : local;
    await Promise.all([tx.store.put(next), tx.done]);
    localChanged();
    return next;
  });

/**
 * Save a journal that is new to this browser (just made or imported) at the top of a group, or of Ungrouped.
 * Any group or place it came with is dropped: those belong to whoever made the file.
 */
export const saveNewJournal = (j: Journal, groupId: string | null = null) =>
  guard(async () => {
    const d = await getDb();
    const tx = d.transaction("journals", "readwrite");
    let lowest: number | null = null;
    for (const o of await tx.store.getAll()) if ((o.groupId ?? null) === groupId && typeof o.order === "number" && (lowest === null || o.order < lowest)) lowest = o.order;
    const saved: Journal = { ...j, groupId, order: lowest === null ? 0 : lowest - 1 };
    await Promise.all([tx.store.put(saved), tx.done]);
    localChanged();
    return saved;
  });

export async function loadJournal(id: string): Promise<Journal | null> {
  return (await (await getDb()).get("journals", id)) ?? null;
}

export async function listJournals(): Promise<JournalSummary[]> {
  const d = await getDb();
  const tx = d.transaction(["journals", "files", "audio"]);
  const all = await tx.objectStore("journals").index("updatedAt").getAll();
  const files = new Map<string, number>();
  let cursor = await tx.objectStore("files").openCursor();
  while (cursor) {
    const id = cursor.key.split("/")[0];
    files.set(id, (files.get(id) ?? 0) + cursor.value.size);
    cursor = await cursor.continue();
  }
  const audio = new Map<string, number>();
  let ac = await tx.objectStore("audio").openCursor();
  while (ac) {
    const id = ac.key.split("/")[0];
    audio.set(id, (audio.get(id) ?? 0) + ac.value.size);
    ac = await ac.continue();
  }
  await tx.done;
  // Hand-picked order first. Journals without one (not yet sorted into the start screen) go after, newest first.
  const byOrder = [...all].reverse().sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || 0);
  return byOrder.map((j) => ({
    id: j.id,
    name: j.name,
    type: j.type,
    updatedAt: j.updatedAt,
    lastStage: j.lastStage,
    groupId: j.groupId ?? null,
    order: typeof j.order === "number" ? j.order : null,
    size: (files.get(j.id) ?? 0) + (j.draft?.sessionId ? (audio.get(j.draft.sessionId) ?? 0) : 0),
  }));
}

export async function deleteJournal(id: string): Promise<void> {
  const d = await getDb();
  const j = await d.get("journals", id);
  const tx = d.transaction(["journals", "files"], "readwrite");
  await Promise.all([tx.objectStore("journals").delete(id), tx.objectStore("files").delete(journalFileRange(id)), tx.done]);
  if (j?.draft?.sessionId) await deleteProject(j.draft.sessionId);
  localChanged();
}

export const putFile = (journalId: string, slot: string, blob: Blob) =>
  guard(async () => void (await (await getDb()).put("files", blob, fileKey(journalId, slot))));

export async function getFile(journalId: string, slot: string): Promise<Blob | null> {
  return (await (await getDb()).get("files", fileKey(journalId, slot))) ?? null;
}

export async function deleteFile(journalId: string, slot: string): Promise<void> {
  await (await getDb()).delete("files", fileKey(journalId, slot));
}

/** Every file of a journal's own, by slot (`draft`, `taste/<id>` and so on). Downloaded picture copies are left out, so `.journal` export never includes them. */
export async function listFiles(journalId: string): Promise<Map<string, Blob>> {
  const d = await getDb();
  const out = new Map<string, Blob>();
  let cursor = await d.transaction("files").store.openCursor(journalFileRange(journalId));
  while (cursor) {
    const slot = cursor.key.slice(journalId.length + 1);
    if (!slot.startsWith(SYNCED_PREFIX)) out.set(slot, cursor.value);
    cursor = await cursor.continue();
  }
  return out;
}

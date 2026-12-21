import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from "idb";
import type { Analysis } from "./dsp";
import type { LiveState } from "./live";
import type { Journal } from "./journal";
import type { Group } from "./journalGroups";
import type { SyncState } from "./syncState";
import type { StemKind } from "./stems";

export type { StemKind };

export type Note = {
  id: string;
  /** Seconds. */
  start: number;
  /** Seconds, or null for a point note. */
  end: number | null;
  text: string;
  resolved: boolean;
  createdAt: number;
  /** The stem this note is about, or null for the whole mix. */
  stemId: string | null;
  /** Last edit, ms. Breaks ties when two people change the same note in a live link. */
  updatedAt?: number;
};

export type Stem = {
  id: string;
  /** Cleaned from the file name, editable. */
  name: string;
  fileName: string;
  /** Guessed from the name, editable. */
  kind: StemKind;
  /** Lane order. */
  order: number;
  /** 1 if the file was detected as mono, even if it was saved as stereo. */
  channels: 1 | 2;
  analysis: Analysis;
  muted: boolean;
  soloed: boolean;
  /** 0 by default, −60..+6. */
  volumeDb: number;
};

/** A commercial track to compare against. Its audio is stored under `${projectId}/ref`. */
export type Reference = {
  name: string;
  fileName: string;
  /** Integrated loudness, for matching it to the mix. */
  integrated: number;
  duration: number;
};

export const REFERENCE_KEY = "ref";

export type Project = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  stems: Stem[];
  /** Analysis of the summed stems, not a mastered bounce. */
  mix: Analysis;
  notes: Note[];
  /** Added in Phase 3. Optional, so older sessions need no upgrade. */
  reference?: Reference;
  /** Set while this session is shared by a live link. */
  live?: LiveState;
};

/** Phase 1 shape, only read during the v1 → v2 migration. */
type ProjectV1 = {
  id: string;
  name: string;
  fileName: string;
  createdAt: number;
  updatedAt: number;
  analysis: Analysis;
  notes: Omit<Note, "stemId">[];
};

export type ProjectSummary = Pick<Project, "id" | "name" | "updatedAt"> & {
  noteCount: number;
  duration: number;
  stemCount: number;
  /** Total size of the stored audio files, in bytes. */
  size: number;
};

interface StemNotesDB extends DBSchema {
  projects: { key: string; value: Project; indexes: { updatedAt: number } };
  /** Keyed `${projectId}/${stemId}`. */
  audio: { key: string; value: Blob };
  journals: { key: string; value: Journal; indexes: { updatedAt: number } };
  /** Journal files (draft, final, mood board images, asset files), keyed `${journalId}/${slot}`. */
  files: { key: string; value: Blob };
  /** Project groups on the journal start screen. */
  groups: { key: string; value: Group };
  /** Journal sync: one record, key `library`. */
  syncState: { key: string; value: SyncState };
}

export const DB_NAME = "stem-notes";
export const DB_VERSION = 5;

export const audioKey = (projectId: string, stemId: string) => `${projectId}/${stemId}`;
// Every key that starts with `${projectId}/`. ￿ sorts after any character a UUID can contain.
const projectAudioRange = (projectId: string) => IDBKeyRange.bound(`${projectId}/`, `${projectId}/￿`);

type UpgradeTx = IDBPTransaction<StemNotesDB, StoreNames<StemNotesDB>[], "versionchange">;

/** Turn every Phase 1 project into a one-stem project, moving its audio to the new key. */
async function migrateV1(tx: UpgradeTx) {
  const projects = tx.objectStore("projects");
  const audio = tx.objectStore("audio");
  let cursor = await projects.openCursor();
  while (cursor) {
    const old = cursor.value as unknown as ProjectV1 & Partial<Project>;
    if (!old.stems) {
      const stem: Stem = {
        id: crypto.randomUUID(),
        name: "mix",
        fileName: old.fileName,
        kind: "other",
        order: 0,
        channels: old.analysis.channels === 1 ? 1 : 2,
        analysis: old.analysis,
        muted: false,
        soloed: false,
        volumeDb: 0,
      };
      const next: Project = {
        id: old.id,
        name: old.name,
        createdAt: old.createdAt,
        updatedAt: old.updatedAt,
        stems: [stem],
        mix: old.analysis,
        notes: old.notes.map((n) => ({ ...n, stemId: null })),
      };
      const blob = await audio.get(old.id);
      if (blob) {
        await audio.put(blob, audioKey(old.id, stem.id));
        await audio.delete(old.id);
      }
      await cursor.update(next);
    }
    cursor = await cursor.continue();
  }
}

export function openStemNotesDB() {
  return openDB<StemNotesDB>(DB_NAME, DB_VERSION, {
    async upgrade(d, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        const projects = d.createObjectStore("projects", { keyPath: "id" });
        projects.createIndex("updatedAt", "updatedAt");
        d.createObjectStore("audio");
      }
      if (oldVersion === 1) await migrateV1(tx);
      if (oldVersion < 3) {
        d.createObjectStore("journals", { keyPath: "id" }).createIndex("updatedAt", "updatedAt");
        d.createObjectStore("files");
      }
      if (oldVersion < 4) d.createObjectStore("groups", { keyPath: "id" });
      if (oldVersion < 5) d.createObjectStore("syncState");
    },
    // Another tab wants a newer version: let it go rather than block its upgrade.
    blocking() {
      void dbPromise?.then((d) => d.close());
      dbPromise = null;
    },
  });
}

let dbPromise: Promise<IDBPDatabase<StemNotesDB>> | null = null;
const db = () => (dbPromise ??= openStemNotesDB());
/** The shared database handle, for the journal storage in `journalDb.ts`. */
export const getDb = db;

/** Save a project, plus any stem audio given (keyed by stem id). */
export async function saveProject(p: Project, audio?: Map<string, Blob>) {
  const d = await db();
  const tx = d.transaction(["projects", "audio"], "readwrite");
  await tx.objectStore("projects").put(p);
  if (audio) for (const [stemId, blob] of audio) await tx.objectStore("audio").put(blob, audioKey(p.id, stemId));
  await tx.done;
}

export async function loadProject(id: string): Promise<{ project: Project; audio: Map<string, Blob> } | null> {
  const d = await db();
  const tx = d.transaction(["projects", "audio"]);
  const project = await tx.objectStore("projects").get(id);
  if (!project) return null;
  const audio = new Map<string, Blob>();
  let cursor = await tx.objectStore("audio").openCursor(projectAudioRange(id));
  while (cursor) {
    audio.set(cursor.key.slice(id.length + 1), cursor.value);
    cursor = await cursor.continue();
  }
  await tx.done;
  return project.stems.every((s) => audio.has(s.id)) ? { project, audio } : null;
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const d = await db();
  const tx = d.transaction(["projects", "audio"]);
  const all = await tx.objectStore("projects").index("updatedAt").getAll();
  // Blob.size is known without reading the audio, so this stays cheap.
  const sizes = new Map<string, number>();
  let cursor = await tx.objectStore("audio").openCursor();
  while (cursor) {
    const pid = cursor.key.split("/")[0];
    sizes.set(pid, (sizes.get(pid) ?? 0) + cursor.value.size);
    cursor = await cursor.continue();
  }
  await tx.done;
  return all.reverse().map((p) => ({
    id: p.id,
    name: p.name,
    updatedAt: p.updatedAt,
    noteCount: p.notes.length,
    duration: p.mix.duration,
    stemCount: p.stems.length,
    size: sizes.get(p.id) ?? 0,
  }));
}

/** Remove one stored audio file, such as a session's reference. */
export async function deleteAudio(projectId: string, key: string) {
  const d = await db();
  await d.delete("audio", audioKey(projectId, key));
}

export async function deleteProject(id: string) {
  const d = await db();
  const tx = d.transaction(["projects", "audio"], "readwrite");
  await Promise.all([tx.objectStore("projects").delete(id), tx.objectStore("audio").delete(projectAudioRange(id)), tx.done]);
}

/** Ask the browser not to evict our storage under pressure. Best-effort. */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    /* ignore */
  }
}

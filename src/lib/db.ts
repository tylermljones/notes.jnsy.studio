import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { Analysis } from "./dsp";

export type Note = {
  id: string;
  /** Seconds. */
  start: number;
  /** Seconds, or null for a point note. */
  end: number | null;
  text: string;
  resolved: boolean;
  createdAt: number;
};

export type Project = {
  id: string;
  name: string;
  fileName: string;
  createdAt: number;
  updatedAt: number;
  analysis: Analysis;
  notes: Note[];
};

export type ProjectSummary = Pick<Project, "id" | "name" | "fileName" | "updatedAt"> & { noteCount: number; duration: number };

interface StemNotesDB extends DBSchema {
  projects: { key: string; value: Project; indexes: { updatedAt: number } };
  audio: { key: string; value: Blob };
}

let dbPromise: Promise<IDBPDatabase<StemNotesDB>> | null = null;
const db = () =>
  (dbPromise ??= openDB<StemNotesDB>("stem-notes", 1, {
    upgrade(d) {
      const projects = d.createObjectStore("projects", { keyPath: "id" });
      projects.createIndex("updatedAt", "updatedAt");
      d.createObjectStore("audio");
    },
  }));

export async function saveProject(p: Project, audio?: Blob) {
  const d = await db();
  const tx = d.transaction(["projects", "audio"], "readwrite");
  await tx.objectStore("projects").put(p);
  if (audio) await tx.objectStore("audio").put(audio, p.id);
  await tx.done;
}

export async function loadProject(id: string) {
  const d = await db();
  const [project, audio] = await Promise.all([d.get("projects", id), d.get("audio", id)]);
  return project && audio ? { project, audio } : null;
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const d = await db();
  const all = await d.getAllFromIndex("projects", "updatedAt");
  return all.reverse().map((p) => ({
    id: p.id,
    name: p.name,
    fileName: p.fileName,
    updatedAt: p.updatedAt,
    noteCount: p.notes.length,
    duration: p.analysis.duration,
  }));
}

export async function deleteProject(id: string) {
  const d = await db();
  const tx = d.transaction(["projects", "audio"], "readwrite");
  await Promise.all([tx.objectStore("projects").delete(id), tx.objectStore("audio").delete(id), tx.done]);
}

/** Ask the browser not to evict our storage under pressure. Best-effort. */
export async function requestPersistence() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch {
    /* ignore */
  }
}

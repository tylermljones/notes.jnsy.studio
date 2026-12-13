import { deleteProject, saveProject, type Project } from "./db";
import type { Engine } from "./engine";
import { importStems, type ImportProgress } from "./importStems";
import { toolsFor, type FileRef, type Journal } from "./journal";
import { deleteFile, putFile } from "./journalDb";
import { isAudioFileName } from "./stems";

export class DraftFileError extends Error {}

const refOf = (file: File, sessionId?: string): FileRef => ({
  name: file.name,
  size: file.size,
  type: file.type,
  addedAt: Date.now(),
  ...(sessionId ? { sessionId } : {}),
});

/** Read an audio file into a saved one-file audio session (what the audit opens). */
export async function importSession(
  name: string,
  file: File,
  engine: Engine,
  onProgress: (p: ImportProgress) => void,
  signal: AbortSignal,
): Promise<Project> {
  const result = await importStems([file], { projectName: name, engine, signal, onProgress });
  await saveProject(result.project, result.audio);
  return result.project;
}

/**
 * Store the first draft. For music the file becomes a one-file audio session, saved once, so the audit
 * can open it. For other types the file is kept as it is.
 */
export async function addDraft(
  journal: Pick<Journal, "id" | "name" | "type">,
  file: File,
  engine: Engine,
  onProgress: (p: ImportProgress) => void,
  signal: AbortSignal,
): Promise<{ draft: FileRef }> {
  if (toolsFor(journal.type).waveformAudit) {
    if (!isAudioFileName(file.name)) throw new DraftFileError("That isn't an audio file. Use WAV, AIFF, FLAC, MP3, M4A, OGG or Opus.");
    return { draft: refOf(file, (await importSession(journal.name, file, engine, onProgress, signal)).id) };
  }
  await putFile(journal.id, "draft", file);
  return { draft: refOf(file) };
}

/** Remove the stored draft, whichever way it was kept. */
export async function removeDraft(journal: Pick<Journal, "id" | "draft">): Promise<void> {
  if (journal.draft?.sessionId) await deleteProject(journal.draft.sessionId);
  else await deleteFile(journal.id, "draft");
}

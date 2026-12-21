import { deleteProject, loadProject, saveProject, type Note } from "./db";
import { importSession } from "./draft";
import type { Engine } from "./engine";
import { newJournal, type FileRef, type Journal } from "./journal";
import { deleteJournal, listFiles, loadJournal, putFile, saveNewJournal } from "./journalDb";
import { JournalFileError, packJournal, readJournalFile } from "./journalFile";
import { journalToMarkdown, MARKDOWN_MAX_BYTES, parseJournalMarkdown, type MarkdownProblem } from "./journalMarkdown";

const SESSION_AUDIO = "session/audio";

/** Everything in a journal as one downloadable file. */
export async function exportJournal(id: string): Promise<{ blob: Blob; fileName: string }> {
  const found = await loadJournal(id);
  if (!found) throw new Error("That journal couldn't be found.");
  // Where it sits on this start screen is local; it doesn't travel with the file.
  const { groupId: _g, order: _o, ...journal } = found;
  void _g;
  void _o;
  const files = await listFiles(id);
  let session: { notes: Note[] } | null = null;
  const sessionId = journal.draft?.sessionId;
  if (sessionId) {
    const found = await loadProject(sessionId);
    const stem = found?.project.stems[0];
    if (found && stem && found.audio.get(stem.id)) {
      files.set(SESSION_AUDIO, found.audio.get(stem.id)!);
      session = { notes: found.project.notes };
    }
  }
  const safe = journal.name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "journal";
  return { blob: packJournal(journal, files, session), fileName: `${safe}.journal` };
}

/**
 * Bring a backup in as a copy with fresh ids. It never overwrites a journal, and a failure part way leaves nothing behind.
 */
export async function importJournal(file: File, engine: Engine, onProgress: (fraction: number) => void = () => {}): Promise<Journal> {
  const { journal: original, entries, sessionNotes } = await readJournalFile(file);
  const clash = await loadJournal(original.id);
  const journal: Journal = {
    ...newJournal(original.name, original.type),
    ...original,
    id: crypto.randomUUID(),
    name: clash ? `${original.name} (copy)` : original.name,
    updatedAt: Date.now(),
    draft: original.draft ? stripSession(original.draft) : null,
  };
  let projectId: string | null = null;
  let saved: Journal;
  try {
    for (const [slot, blob] of entries) if (slot !== SESSION_AUDIO) await putFile(journal.id, slot, blob);
    const audio = entries.get(SESSION_AUDIO);
    if (audio && original.draft) {
      const project = await importSession(
        journal.name,
        new File([audio], original.draft.name, { type: original.draft.type || audio.type }),
        engine,
        (p) => onProgress(p.overall),
        new AbortController().signal,
      );
      projectId = project.id;
      // Notes pinned to a stem in an old session have nowhere to go now: they sit on the whole file.
      await saveProject({ ...project, notes: (sessionNotes ?? []).map((n) => ({ ...n, stemId: null })) });
      journal.draft = { ...original.draft, sessionId: project.id };
    }
    saved = await saveNewJournal(journal);
  } catch (e) {
    await deleteJournal(journal.id).catch(() => {});
    if (projectId) await deleteProject(projectId).catch(() => {});
    throw e;
  }
  return saved;
}

const stripSession = (d: FileRef): FileRef => {
  const { sessionId: _unused, ...rest } = d;
  void _unused;
  return rest;
};

const safeName = (name: string) => name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "journal";

/** A journal's text as a Markdown file. Pictures and files stay out of it. */
export async function exportJournalMarkdown(id: string): Promise<{ blob: Blob; fileName: string }> {
  const journal = await loadJournal(id);
  if (!journal) throw new Error("That journal couldn't be found.");
  return { blob: new Blob([journalToMarkdown(journal)], { type: "text/markdown" }), fileName: `${safeName(journal.name)}.md` };
}

/** Make a new journal from a Markdown file. It never touches an existing journal. `problems` lists what couldn't be placed. */
export async function importJournalMarkdown(file: File): Promise<{ journal: Journal; problems: MarkdownProblem[] }> {
  if (file.size > MARKDOWN_MAX_BYTES) throw new JournalFileError("That Markdown file is over 1 MB, which is far more than a journal needs.");
  const { journal, problems } = parseJournalMarkdown(await file.text());
  const saved = await saveNewJournal(journal);
  return { journal: saved, problems };
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Engine } from "@/lib/engine";
import { exportJournal, importJournal } from "@/lib/journalBackup";
import { JournalFileError } from "@/lib/journalFile";
import { JOURNAL_TYPES, newJournal, STAGES, type JournalType } from "@/lib/journal";
import { deleteJournal, listJournals, saveJournal, type JournalSummary } from "@/lib/journalDb";

const typeLabel = (t: JournalType) => JOURNAL_TYPES.find((x) => x.id === t)?.label ?? t;

/** The journals on the start screen, plus the "New journal" form. */
export function JournalList({ onOpen, getEngine }: { onOpen: (id: string) => void; getEngine: () => Engine }) {
  const [journals, setJournals] = useState<JournalSummary[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState<JournalType>("music");
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState<number | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => setJournals(await listJournals()), []);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const create = async () => {
    try {
      const j = newJournal(name.trim() || "Untitled", type);
      await saveJournal(j);
      onOpen(j.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't make the journal.");
    }
  };

  const importFile = async (file: File) => {
    setError(null);
    setImporting(0);
    try {
      await importJournal(file, getEngine(), setImporting);
      await refresh();
    } catch (e) {
      setError(e instanceof JournalFileError ? e.message : "Couldn't import that file.");
    } finally {
      setImporting(null);
    }
  };

  const download = async (j: JournalSummary) => {
    const { blob, fileName } = await exportJournal(j.id);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };

  const remove = async (j: JournalSummary) => {
    if (!window.confirm(`Delete “${j.name}” and everything in it? This can't be undone.`)) return;
    await deleteJournal(j.id);
    void refresh();
  };

  return (
    <section className="journals" aria-label="Journals">
      <div className="journals-head">
        <h2>Journals</h2>
        <span className="row">
          <button type="button" className="link" disabled={importing !== null} onClick={() => importRef.current?.click()}>
            {importing !== null ? "Importing…" : "Import a journal"}
          </button>
          {!creating && (
            <button type="button" className="btn primary" onClick={() => setCreating(true)}>
              New journal
            </button>
          )}
        </span>
      </div>

      <input
        ref={importRef}
        type="file"
        accept=".journal"
        hidden
        data-testid="journal-import-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void importFile(f);
        }}
      />
      {error && !creating && <p className="error" role="alert">{error}</p>}

      {creating && (
        <form
          className="new-journal"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <label className="field">
            <span className="field-label">Journal name</span>
            <input autoFocus value={name} placeholder="What is it called?" onChange={(e) => setName(e.target.value)} />
          </label>
          <fieldset className="type-picker">
            <legend>What are we working on today?</legend>
            <div className="type-cards">
              {JOURNAL_TYPES.map((t) => (
                <label key={t.id} className={`type-card${type === t.id ? " on" : ""}`}>
                  <input type="radio" name="new-type" checked={type === t.id} onChange={() => setType(t.id)} />
                  <span className="type-name">{t.label}</span>
                  <span className="muted">{t.blurb}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="row">
            <button type="submit" className="btn primary">Create journal</button>
            <button type="button" className="link" onClick={() => setCreating(false)}>Cancel</button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </form>
      )}

      {journals && journals.length === 0 && !creating && <p className="muted">No journals yet. Start one to take an idea from brief to release.</p>}
      {journals && journals.length > 0 && (
        <ul className="journal-items">
          {journals.map((j) => (
            <li key={j.id}>
              <button type="button" className="journal-open recent-like" onClick={() => onOpen(j.id)}>
                <span className="recent-name">{j.name}</span>
                <span className="muted">
                  {typeLabel(j.type)} · last worked on {STAGES.find((s) => s.id === j.lastStage)?.label.toLowerCase()} · {new Date(j.updatedAt).toLocaleDateString()}
                </span>
              </button>
              <button type="button" className="link" onClick={() => void download(j)} aria-label={`Export ${j.name}`}>
                Export
              </button>
              <button type="button" className="link danger" onClick={() => void remove(j)} aria-label={`Delete ${j.name}`}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Engine } from "@/lib/engine";
import { downloadBlob } from "@/lib/download";
import { exportJournal, exportJournalMarkdown, importJournal, importJournalMarkdown } from "@/lib/journalBackup";
import { JournalFileError } from "@/lib/journalFile";
import type { MarkdownProblem } from "@/lib/journalMarkdown";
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
  const [notice, setNotice] = useState<MarkdownProblem[] | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const markdownRef = useRef<HTMLInputElement>(null);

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
    setNotice(null);
    setImporting(0);
    try {
      if (/\.(md|markdown)$/i.test(file.name)) {
        const { problems } = await importJournalMarkdown(file);
        if (problems.length) setNotice(problems);
      } else await importJournal(file, getEngine(), setImporting);
      await refresh();
    } catch (e) {
      setError(e instanceof JournalFileError ? e.message : "Couldn't import that file.");
    } finally {
      setImporting(null);
    }
  };

  const download = async (j: JournalSummary) => {
    const { blob, fileName } = await exportJournal(j.id);
    downloadBlob(blob, fileName);
  };

  const downloadMarkdown = async (j: JournalSummary) => {
    const { blob, fileName } = await exportJournalMarkdown(j.id);
    downloadBlob(blob, fileName);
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
          <button type="button" className="link" disabled={importing !== null} onClick={() => markdownRef.current?.click()}>
            Import Markdown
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
        accept=".journal,.md,.markdown"
        hidden
        data-testid="journal-import-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void importFile(f);
        }}
      />
      <input
        ref={markdownRef}
        type="file"
        accept=".md,.markdown,text/markdown"
        hidden
        data-testid="markdown-import-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void importFile(f);
        }}
      />
      {error && !creating && <p className="error" role="alert">{error}</p>}
      {notice && (
        <div className="muted" role="status" data-testid="markdown-notice">
          <p>Imported as a new journal. {notice.length === 1 ? "One line" : `${notice.length} lines`} couldn't be placed:</p>
          <ul>
            {notice.slice(0, 8).map((p, i) => (
              <li key={i}>
                Line {p.line}: {p.reason}
              </li>
            ))}
            {notice.length > 8 && <li>and {notice.length - 8} more</li>}
          </ul>
        </div>
      )}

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
              <button type="button" className="link" onClick={() => void downloadMarkdown(j)} aria-label={`Download ${j.name} as Markdown`}>
                Markdown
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

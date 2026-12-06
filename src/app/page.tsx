"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Editor } from "@/components/Editor";
import { CancelledError } from "@/lib/analyzeFile";
import { deleteProject, listProjects, loadProject, requestPersistence, saveProject, type Project, type ProjectSummary } from "@/lib/db";
import { Engine, formatTime } from "@/lib/engine";
import { gatherDropped, gatherPicked, type Gathered } from "@/lib/gatherFiles";
import { importStems, openStems, type ImportProgress } from "@/lib/importStems";
import { MAX_STEMS } from "@/lib/stems";

type View =
  | { kind: "library" }
  | { kind: "busy"; label: string; progress: ImportProgress | null }
  | { kind: "editor"; project: Project; warnings: string[] };

const ACCEPT = "audio/*,.wav,.aif,.aiff,.flac,.mp3,.m4a,.ogg,.opus";

const formatSize = (bytes: number) =>
  bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;

export default function Home() {
  const engineRef = useRef<Engine | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [view, setView] = useState<View>({ kind: "library" });
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  const engine = () => (engineRef.current ??= new Engine());

  const refresh = useCallback(async () => setProjects(await listProjects()), []);

  useEffect(() => {
    void refresh();
    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [refresh]);

  // React doesn't know the non-standard `webkitdirectory` attribute, so set it directly.
  useEffect(() => {
    folderRef.current?.setAttribute("webkitdirectory", "");
  }, []);

  const startImport = async ({ files, folderName }: Gathered) => {
    setError(null);
    if (!files.length) {
      setError("No audio files found. Stem Notes reads WAV, AIFF, FLAC, MP3, M4A, OGG and Opus.");
      return;
    }
    if (files.length > MAX_STEMS) {
      setError(`Found ${files.length} audio files. A session can have up to ${MAX_STEMS} stems, so nothing was imported.`);
      return;
    }
    const projectName =
      folderName ?? (files.length === 1 ? files[0].name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() : "new session");
    const abort = new AbortController();
    abortRef.current = abort;
    const label = files.length === 1 ? `Importing ${files[0].name}` : `Importing ${files.length} stems`;
    setView({ kind: "busy", label, progress: null });
    try {
      const result = await importStems(files, {
        projectName,
        engine: engine(),
        signal: abort.signal,
        onProgress: (progress) => setView({ kind: "busy", label, progress }),
      });
      if (abort.signal.aborted) throw new CancelledError();
      const warnings: string[] = [];
      if (result.shortStems.length)
        warnings.push(`These stems are shorter than the rest, so check they were bounced from the same start: ${result.shortStems.join(", ")}.`);
      const { project } = result;
      if (result.memoryWarning) warnings.push(result.memoryWarning);
      await saveProject(project, result.audio);
      void requestPersistence();
      engine().load(project.stems.map((s) => ({ ...s, buffer: result.buffers.get(s.id)! })));
      setView({ kind: "editor", project, warnings });
    } catch (e) {
      if (!(e instanceof CancelledError)) {
        console.error(e);
        setError("Couldn't import those files. Try WAV, AIFF, FLAC or MP3 stems.");
      }
      setView({ kind: "library" });
    } finally {
      abortRef.current = null;
    }
  };

  const openProject = async (id: string) => {
    setError(null);
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      setView({ kind: "busy", label: "Opening", progress: null });
      const found = await loadProject(id);
      if (!found) throw new Error("missing");
      const buffers = await openStems(found.project, found.audio, {
        engine: engine(),
        signal: abort.signal,
        onProgress: (progress) => setView({ kind: "busy", label: `Opening ${found.project.name}`, progress }),
      });
      engine().load(found.project.stems.map((s) => ({ ...s, buffer: buffers.get(s.id)! })));
      setView({ kind: "editor", project: found.project, warnings: [] });
    } catch (e) {
      if (!(e instanceof CancelledError)) {
        console.error(e);
        setError("Couldn't open that session. Its audio may have been cleared by the browser.");
      }
      setView({ kind: "library" });
    } finally {
      abortRef.current = null;
    }
  };

  const remove = async (p: ProjectSummary) => {
    if (!window.confirm(`Delete “${p.name}” and its ${p.noteCount} notes? This can't be undone.`)) return;
    await deleteProject(p.id);
    void refresh();
  };

  if (view.kind === "editor") {
    return (
      <Editor
        key={view.project.id}
        project={view.project}
        engine={engine()}
        warnings={view.warnings}
        onClose={() => {
          engine().pause();
          setView({ kind: "library" });
          void refresh();
        }}
      />
    );
  }

  const busy = view.kind === "busy";

  return (
    <main
      className="library"
      onDragOver={(e) => {
        e.preventDefault();
        if (!busy) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (busy) return;
        // Must start synchronously: the drop's items stop working once this handler returns.
        void gatherDropped(e.dataTransfer).then(startImport);
      }}
    >
      <header className="brand">
        <a className="home-link" href="https://jnsy.studio">
          ← jnsy.studio
        </a>
        <h1>Stem Notes</h1>
        <p className="muted">Timestamped notes on your mixes and stems. Everything stays in this browser.</p>
      </header>

      {view.kind === "busy" ? (
        <ImportPanel label={view.label} progress={view.progress} onCancel={() => abortRef.current?.abort()} />
      ) : (
        <div className="drop-wrap">
          <button type="button" className={`drop${dragging ? " over" : ""}`} onClick={() => fileRef.current?.click()}>
            <span className="drop-title">Drop a mix or a folder of stems here</span>
            <span className="muted">or click to choose files · WAV, AIFF, FLAC, MP3 · up to {MAX_STEMS} stems</span>
          </button>
          <button type="button" className="link" onClick={() => folderRef.current?.click()}>
            Choose a folder
          </button>
        </div>
      )}
      <input
        ref={fileRef}
        type="file"
        accept={ACCEPT}
        multiple
        hidden
        data-testid="file-input"
        onChange={(e) => {
          const g = e.target.files ? gatherPicked(e.target.files) : null;
          e.target.value = "";
          if (g) void startImport({ ...g, folderName: null });
        }}
      />
      <input
        ref={folderRef}
        type="file"
        hidden
        onChange={(e) => {
          const g = e.target.files ? gatherPicked(e.target.files) : null;
          e.target.value = "";
          if (g) void startImport(g);
        }}
      />
      {error && <p className="error" role="alert">{error}</p>}

      {projects && projects.length > 0 && (
        <section className="recent">
          <h2>Recent</h2>
          <ul>
            {projects.map((p) => (
              <li key={p.id}>
                <button type="button" className="recent-open" onClick={() => void openProject(p.id)} disabled={busy}>
                  <span className="recent-name">{p.name}</span>
                  <span className="muted">
                    {p.stemCount} {p.stemCount === 1 ? "stem" : "stems"} · {formatSize(p.size)} · {formatTime(p.duration)} · {p.noteCount}{" "}
                    {p.noteCount === 1 ? "note" : "notes"} · {new Date(p.updatedAt).toLocaleDateString()}
                  </span>
                </button>
                <button type="button" className="link danger" onClick={() => void remove(p)} aria-label={`Delete ${p.name}`}>
                  Delete
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}

const STATUS_LABEL = { waiting: "waiting", decoding: "decoding", analysing: "analysing", done: "done" } as const;

function ImportPanel({ label, progress, onCancel }: { label: string; progress: ImportProgress | null; onCancel: () => void }) {
  return (
    <div className="drop busy import" aria-live="polite">
      <div className="import-head">
        <p>{label}…</p>
        <button type="button" className="link danger" onClick={onCancel}>
          Cancel
        </button>
      </div>
      <div className="progress">
        <div
          style={{ width: progress ? `${Math.round(progress.overall * 100)}%` : "100%" }}
          className={progress ? "" : "indeterminate"}
        />
      </div>
      {progress?.memoryWarning && <p className="import-warn">{progress.memoryWarning}</p>}
      {progress && (
        <ul className="import-rows">
          {progress.stems.map((s, i) => (
            <li key={i}>
              <span className="import-name">{s.name}</span>
              <span className="progress small">
                <span style={{ width: `${Math.round((s.status === "done" ? 1 : s.status === "analysing" ? s.fraction : 0) * 100)}%` }} />
              </span>
              <span className="muted import-status">
                {s.status === "analysing" ? `analysing ${Math.round(s.fraction * 100)}%` : STATUS_LABEL[s.status]}
              </span>
            </li>
          ))}
          {progress.mix !== null && progress.stems.length > 1 && (
            <li>
              <span className="import-name">mix (sum)</span>
              <span className="progress small">
                <span style={{ width: `${Math.round(progress.mix * 100)}%` }} />
              </span>
              <span className="muted import-status">{progress.mix >= 1 ? "done" : progress.mix > 0 ? `analysing ${Math.round(progress.mix * 100)}%` : "waiting"}</span>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

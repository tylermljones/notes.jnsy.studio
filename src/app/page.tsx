"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Editor } from "@/components/Editor";
import { analyzeBuffer } from "@/lib/analyzeFile";
import { deleteProject, listProjects, loadProject, requestPersistence, saveProject, type Project, type ProjectSummary } from "@/lib/db";
import { formatTime, Player } from "@/lib/player";

type View =
  | { kind: "library" }
  | { kind: "busy"; label: string; progress: number | null }
  | { kind: "editor"; project: Project };

const ACCEPT = "audio/*,.wav,.aif,.aiff,.flac,.mp3,.m4a,.ogg";

export default function Home() {
  const playerRef = useRef<Player | null>(null);
  const [view, setView] = useState<View>({ kind: "library" });
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const player = () => (playerRef.current ??= new Player());

  const refresh = useCallback(async () => setProjects(await listProjects()), []);

  useEffect(() => {
    void refresh();
    return () => {
      playerRef.current?.dispose();
      playerRef.current = null;
    };
  }, [refresh]);

  const openFile = async (file: File) => {
    setError(null);
    try {
      setView({ kind: "busy", label: `Decoding ${file.name}`, progress: null });
      const buffer = await player().decode(await file.arrayBuffer());
      setView({ kind: "busy", label: "Measuring loudness and frequency bands", progress: 0 });
      const analysis = await analyzeBuffer(buffer, (p) =>
        setView({ kind: "busy", label: "Measuring loudness and frequency bands", progress: p }),
      );
      const now = Date.now();
      const project: Project = {
        id: crypto.randomUUID(),
        name: file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim(),
        fileName: file.name,
        createdAt: now,
        updatedAt: now,
        analysis,
        notes: [],
      };
      await saveProject(project, file);
      void requestPersistence();
      player().load(buffer);
      setView({ kind: "editor", project });
    } catch (e) {
      console.error(e);
      setError(`Couldn't open ${file.name}. Try a WAV, AIFF, FLAC or MP3 file.`);
      setView({ kind: "library" });
    }
  };

  const openProject = async (id: string) => {
    setError(null);
    try {
      setView({ kind: "busy", label: "Opening", progress: null });
      const found = await loadProject(id);
      if (!found) throw new Error("missing");
      const buffer = await player().decode(await found.audio.arrayBuffer());
      player().load(buffer);
      setView({ kind: "editor", project: found.project });
    } catch (e) {
      console.error(e);
      setError("Couldn't open that track. Its audio may have been cleared by the browser.");
      setView({ kind: "library" });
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
        player={player()}
        onClose={() => {
          player().pause();
          setView({ kind: "library" });
          void refresh();
        }}
      />
    );
  }

  return (
    <main
      className="library"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        const f = e.dataTransfer.files[0];
        if (f) void openFile(f);
      }}
    >
      <header className="brand">
        <h1>Stem Notes</h1>
        <p className="muted">Timestamped notes on your mixes. Everything stays in this browser.</p>
      </header>

      {view.kind === "busy" ? (
        <div className="drop busy" aria-live="polite">
          <p>{view.label}…</p>
          <div className="progress">
            <div style={{ width: view.progress === null ? "100%" : `${Math.round(view.progress * 100)}%` }} className={view.progress === null ? "indeterminate" : ""} />
          </div>
        </div>
      ) : (
        <button type="button" className={`drop${dragging ? " over" : ""}`} onClick={() => inputRef.current?.click()}>
          <span className="drop-title">Drop a mix here</span>
          <span className="muted">or click to choose a file · WAV, AIFF, FLAC, MP3</span>
        </button>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void openFile(f);
        }}
      />
      {error && <p className="error" role="alert">{error}</p>}

      {projects && projects.length > 0 && (
        <section className="recent">
          <h2>Recent</h2>
          <ul>
            {projects.map((p) => (
              <li key={p.id}>
                <button type="button" className="recent-open" onClick={() => void openProject(p.id)} disabled={view.kind === "busy"}>
                  <span className="recent-name">{p.name}</span>
                  <span className="muted">
                    {formatTime(p.duration)} · {p.noteCount} {p.noteCount === 1 ? "note" : "notes"} · {new Date(p.updatedAt).toLocaleDateString()}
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

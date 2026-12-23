"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Editor } from "@/components/Editor";
import { SiteBar } from "@/components/SiteBar";
import { SyncMenu } from "@/components/SyncMenu";
import { JournalList } from "@/components/journal/JournalList";
import { useLibrarySync } from "@/components/journal/useLibrarySync";
import { JournalView } from "@/components/journal/JournalView";
import { CancelledError } from "@/lib/analyzeFile";
import { deleteProject, listProjects, requestPersistence, saveProject, type Project, type ProjectSummary } from "@/lib/db";
import { Engine, formatTime } from "@/lib/engine";
import { gatherDropped, gatherPicked, type Gathered } from "@/lib/gatherFiles";
import { importStems, type ImportProgress } from "@/lib/importStems";
import { decodeLinkHash, isNotesFileName, mergeNotes, NotesFileError, parseNotesFile, sessionMatchScore, type NotesFile } from "@/lib/exchange";
import { mergeSummary } from "@/components/ShareMenu";
import { DEMO_ID, DEMO_PATH } from "@/lib/demo";
import { seedDemo } from "@/lib/seedDemo";
import { LiveDecryptError, liveKeyFrom, liveKeys, syncKeys, syncKeyFrom, syncSession } from "@/lib/live";
import { startLibrarySync } from "@/lib/librarySync";
import { getSyncState } from "@/lib/syncState";
import { joinKind } from "@/lib/syncLink";
import { fetchLive, LiveEndedError } from "@/lib/liveSync";
import { formatBytes } from "@/lib/format";
import { openAudioSession } from "@/lib/session";
import { AUDIO_ACCEPT, AUDIO_FORMATS_LABEL } from "@/lib/stems";
import { PLUGIN_DOWNLOAD_URL, PLUGIN_INSTALL_HINT } from "@/lib/plugin";

type Pending = { file: NotesFile; from: string; live?: string };

type View =
  | { kind: "library" }
  | { kind: "busy"; label: string; progress: ImportProgress | null }
  | { kind: "editor"; project: Project; warnings: string[] }
  | { kind: "journal"; id: string };

export default function Home() {
  // Keeps journals in step across devices when sync is on. The status feeds the sync menu.
  const syncStatus = useLibrarySync();
  // A sync link waiting for the person to confirm. Nothing is fetched or written until they do.
  const [joining, setJoining] = useState<{ key: string; replaces: boolean } | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [view, setView] = useState<View>({ kind: "library" });
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const notesRef = useRef<HTMLInputElement>(null);
  // Notes from a share link or a .stemnotes file, waiting for their audio.
  // `live` is the key when they came from a live link: the session then joins it.
  const [pending, setPendingState] = useState<Pending | null>(null);
  const pendingRef = useRef(pending);
  const setPending = (p: typeof pending) => {
    pendingRef.current = p;
    setPendingState(p);
    // A used or dismissed link shouldn't come back on reload.
    if (!p && location.hash) history.replaceState(null, "", location.pathname + location.search);
  };

  /** Merge any waiting notes into a project about to open. Returns a banner message, or null. */
  const takePending = (project: Project): string | null => {
    const p = pendingRef.current;
    if (!p) return null;
    setPending(null);
    if (p.live) {
      project.notes = syncSession(project, null, p.file).notes;
      project.live = { key: p.live, version: 0, base: null };
      const n = p.file.notes.length;
      return `Joined the live link (${n} ${n === 1 ? "note" : "notes"}). Changes now sync both ways.`;
    }
    const result = mergeNotes(project, p.file);
    project.notes = result.notes;
    return mergeSummary(result, p.from);
  };

  const engine = () => (engineRef.current ??= new Engine());

  // /demo opens the filled-in example. It's the same page (see next.config), so it works offline too.
  useEffect(() => {
    if (location.pathname !== DEMO_PATH) return;
    seedDemo().then(
      () => setView({ kind: "journal", id: DEMO_ID }),
      () => setError("Couldn't open the example. Check your connection and reload."),
    );
  }, []);

  const refresh = useCallback(async () => setProjects(await listProjects()), []);

  // Open a notes link, now and whenever the address changes to one.
  useEffect(() => {
    const read = async () => {
      try {
        const live = liveKeyFrom(location.hash);
        if (live) {
          const got = await fetchLive(liveKeys(live));
          if (got) {
            setError(null);
            setPending({ file: got.file, from: "from the live link", live });
          }
          return;
        }
        const file = await decodeLinkHash(location.hash);
        if (file) {
          setError(null);
          setPending({ file, from: "from the link" });
        }
      } catch (e) {
        if (e instanceof LiveEndedError || e instanceof LiveDecryptError || e instanceof NotesFileError) setError(e.message);
        else setError("Couldn't read that notes link. Check your connection and reload.");
      }
    };
    void read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
    // setPending only touches a ref and state setters, so this runs once.
  }, []);

  // Open a sync link, now and whenever the address changes to one. Only asks; never joins by itself.
  useEffect(() => {
    let cancelled = false;
    const clearHash = () => history.replaceState(null, "", location.pathname + location.search);
    const read = async () => {
      const key = syncKeyFrom(location.hash);
      if (!key) return;
      const have = (await getSyncState().catch(() => null))?.key;
      if (cancelled) return;
      if (joinKind(have, key) === "same") return clearHash();
      setJoining({ key, replaces: joinKind(have, key) === "replace" });
    };
    void read();
    window.addEventListener("hashchange", read);
    return () => {
      cancelled = true;
      window.removeEventListener("hashchange", read);
    };
  }, []);

  const joinSync = async (key: string) => {
    try {
      // Check the room has something in it first. An empty one is a stopped link (or one never used),
      // and joining it would upload this device's journals and quietly recreate a copy someone deleted.
      const res = await fetch(`/api/sync/${syncKeys(key).room}`, { cache: "no-store" });
      const body = res.ok ? ((await res.json()) as { blob?: string }) : null;
      if (!body?.blob) {
        setError(res.ok ? "Nothing is stored for this sync link. It may have been stopped, or the other device hasn't sent yet." : "Couldn't reach the server to check this link. Check your connection and try again.");
        return;
      }
      await startLibrarySync(key);
      setError(null);
      setJoining(null);
      history.replaceState(null, "", location.pathname + location.search);
    } catch {
      setError("Couldn't turn sync on. Check your connection and try again.");
    }
  };

  const readNotesFile = async (f: File) => {
    try {
      setError(null);
      setPending({ file: parseNotesFile(await f.text()), from: `from ${f.name}` });
    } catch (e) {
      setError(e instanceof NotesFileError ? e.message : "Couldn't read that notes file.");
    }
  };

  useEffect(() => {
    void refresh();
    return () => {
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, [refresh]);

  const startImport = async (gathered: Gathered) => {
    setError(null);
    // One audio file per session now. Anything extra is left out, and we say so.
    const files = gathered.files.slice(0, 1);
    const extra = gathered.files.length - files.length;
    if (!files.length) {
      setError(`No audio files found. Stem Notes reads ${AUDIO_FORMATS_LABEL}.`);
      return;
    }
    const projectName = files[0].name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "new session";
    const abort = new AbortController();
    abortRef.current = abort;
    const label = `Importing ${files[0].name}`;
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
      if (extra > 0) warnings.push(`You added ${extra + 1} audio files. Stem Notes works on one file at a time, so only ${files[0].name} was opened.`);
      const { project } = result;
      if (result.memoryWarning) warnings.push(result.memoryWarning);
      const merged = takePending(project);
      if (merged) warnings.unshift(merged);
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
      const project = await openAudioSession(id, engine(), {
        signal: abort.signal,
        onProgress: (progress, name) => setView({ kind: "busy", label: `Opening ${name}`, progress }),
      });
      const merged = takePending(project);
      if (merged) await saveProject(project);
      setView({ kind: "editor", project, warnings: merged ? [merged] : [] });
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

  if (view.kind === "journal") {
    return (
      <JournalView
        key={view.id}
        id={view.id}
        engine={engine()}
        onClose={() => {
          engine().pause();
          // Back from the example goes to the ordinary address, so a reload doesn't reopen it.
          if (location.pathname === DEMO_PATH) history.replaceState(null, "", "/");
          setView({ kind: "library" });
          void refresh();
        }}
      />
    );
  }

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
    <>
    <SiteBar />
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
        const notesFile = [...e.dataTransfer.files].find((f) => isNotesFileName(f.name));
        // Must start synchronously: the drop's items stop working once this handler returns.
        const gathering = gatherDropped(e.dataTransfer);
        void (async () => {
          if (notesFile) await readNotesFile(notesFile);
          const g = await gathering;
          // A notes file on its own just waits for its audio.
          if (g.files.length || !notesFile) void startImport(g);
        })();
      }}
    >
      <header className="brand">
        <span className="timecode" aria-hidden="true">01:00 · journals</span>
        <h1>Creative journal</h1>
        <p className="muted">Take an idea from brief to release, one page per project. Your journals are saved in this browser. They only leave it if you turn on sync, and then only as a copy the server can&apos;t read.</p>
      </header>

      {joining && (
        <JoinSync
          replaces={joining.replaces}
          onJoin={() => void joinSync(joining.key)}
          onCancel={() => {
            setJoining(null);
            history.replaceState(null, "", location.pathname + location.search);
          }}
        />
      )}

      <JournalList getEngine={engine} onOpen={(id) => setView({ kind: "journal", id })} />

      <SyncMenu status={syncStatus} onJoinKey={(key) => setJoining({ key, replaces: false })} />

      {pending && !busy && <PendingNotes pending={pending} projects={projects ?? []} onOpen={(id) => void openProject(id)} onDismiss={() => setPending(null)} />}

      {view.kind === "busy" ? (
        <ImportPanel label={view.label} progress={view.progress} onCancel={() => abortRef.current?.abort()} />
      ) : pending ? (
        // Only shown when someone opens a share or live link and needs to add the audio it belongs to.
        <div className="drop-wrap">
          <button type="button" className={`drop${dragging ? " over" : ""}`} onClick={() => fileRef.current?.click()}>
            <span className="drop-title">Just add notes to an audio file</span>
            <span className="muted">or click to choose a file · WAV, AIFF, FLAC, MP3</span>
          </button>
          <span className="drop-links">
            <button type="button" className="link" onClick={() => notesRef.current?.click()}>
              Open a .stemnotes file
            </button>
            <a className="link" href={PLUGIN_DOWNLOAD_URL} title={`Stem Notes Inbox, a VST3 plugin for Windows that shows these notes in your DAW. ${PLUGIN_INSTALL_HINT}`}>
              Get the DAW plugin
            </a>
          </span>
        </div>
      ) : null}
      <input
        ref={fileRef}
        type="file"
        accept={AUDIO_ACCEPT}
        hidden
        data-testid="file-input"
        onChange={(e) => {
          const g = e.target.files ? gatherPicked(e.target.files) : null;
          e.target.value = "";
          if (g) void startImport(g);
        }}
      />
      <input
        ref={notesRef}
        type="file"
        accept=".stemnotes"
        hidden
        data-testid="start-notes-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void readNotesFile(f);
        }}
      />
      {error && <p className="error" role="alert">{error}</p>}

      {projects && projects.length > 0 && (
        <section className="recent">
          <h2>Earlier audio sessions</h2>
          <ul>
            {projects.map((p) => (
              <li key={p.id}>
                <button type="button" className="recent-open" onClick={() => void openProject(p.id)} disabled={busy}>
                  <span className="recent-name">{p.name}</span>
                  <span className="muted">
                    {formatBytes(p.size)} · {formatTime(p.duration)} · {p.noteCount}{" "}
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
    </>
  );
}

function JoinSync({ replaces, onJoin, onCancel }: { replaces: boolean; onJoin: () => void; onCancel: () => void }) {
  return (
    <section className="notes-pending" aria-label="Join journal sync">
      <p>
        <strong>Join journal sync?</strong>
      </p>
      <p>
        The journals from the other device will appear here. Anything already on this device will be merged in and sent to the other device. Nothing is deleted.
      </p>
      {replaces && (
        <p className="error" style={{ margin: 0 }}>
          This device already syncs with a different link. Joining replaces it. The old shared copy is not deleted, so devices still using it carry on.
        </p>
      )}
      <p>
        <button type="button" className="btn primary" onClick={onJoin}>
          Join sync
        </button>{" "}
        <button type="button" className="btn" onClick={onCancel}>
          Not now
        </button>
      </p>
    </section>
  );
}

function PendingNotes({
  pending: { file },
  projects,
  onOpen,
  onDismiss,
}: {
  pending: Pending;
  projects: ProjectSummary[];
  onOpen: (id: string) => void;
  onDismiss: () => void;
}) {
  const matches = projects
    .map((p) => ({ p, score: sessionMatchScore(p, file) }))
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score);
  const n = file.notes.length;
  const stems = file.session.stems.map((s) => s.name).join(", ");
  return (
    <section className="notes-pending" aria-label="Notes waiting for audio">
      <p>
        {n} {n === 1 ? "note" : "notes"} for <strong>{file.session.name}</strong>{" "}
        <span className="muted">
          · {formatTime(file.session.duration)} · {file.session.stems.length} {file.session.stems.length === 1 ? "stem" : "stems"}
          {stems && `: ${stems}`}
        </span>
      </p>
      {matches.length > 0 && (
        <ul>
          {matches.map(({ p }) => (
            <li key={p.id}>
              <button type="button" className="btn" onClick={() => onOpen(p.id)}>
                Open in “{p.name}”
              </button>{" "}
              <span className="muted">
                {formatTime(p.duration)} · {p.noteCount} {p.noteCount === 1 ? "note" : "notes"} already
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="muted">
        {matches.length ? "Or drop" : "Drop"} the same mix or stems below and the notes will be added to them.{" "}
        <button type="button" className="link" onClick={onDismiss}>
          Dismiss
        </button>
      </p>
    </section>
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

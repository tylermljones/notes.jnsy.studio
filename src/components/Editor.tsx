"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useFitHeight } from "./useFitHeight";
import type { Note, Project } from "@/lib/db";
import { deleteAudio, REFERENCE_KEY, saveProject } from "@/lib/db";
import { matchGainDb } from "@/lib/dsp";
import { formatTime, type Engine, type Listening } from "@/lib/engine";
import { analyseReference } from "@/lib/importStems";
import { fullView, zoomAround, type Range, type View } from "@/lib/view";
import { mergeNotes, type NotesFile } from "@/lib/exchange";
import { AUDIO_ACCEPT } from "@/lib/stems";
import { ShareMenu } from "./ShareMenu";
import { SiteBar } from "./SiteBar";
import { useLiveSync } from "./useLiveSync";
import { endLive, type LiveStatus } from "@/lib/liveSync";
import { newLiveKey } from "@/lib/live";
import { Timeline, type LaneId, type Selection } from "./Timeline";

type Props = {
  project: Project;
  engine: Engine;
  /** Shown once as dismissible banners (short stems, memory). */
  warnings: string[];
  onClose?: () => void;
  /** Inside a journal's audit: no library button or session name, no reference slot, and shortcuts only while it has focus. */
  embedded?: boolean;
};

const fmtLufs = (v: number) => (isFinite(v) ? `${v.toFixed(1).replace("-", "−")}` : "—");

export function Editor({ project: initial, engine, warnings: initialWarnings, onClose, embedded = false }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [project, setProject] = useState(initial);
  const [playing, setPlaying] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [focusedLane, setFocusedLane] = useState<LaneId | null>(null);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [focusNoteId, setFocusNoteId] = useState<string | null>(null);
  const [warnings, setWarnings] = useState(initialWarnings);
  const liveStatus = useLiveSync(project, setProject, (msg) => setWarnings((ws) => [msg, ...ws.filter((w) => w !== msg)]));
  const startLive = () => {
    const key = newLiveKey();
    setProject((p) => ({ ...p, live: { key, version: 0, base: null } }));
    return key;
  };
  const stopLive = async () => {
    const live = project.live;
    setProject((p) => ({ ...p, live: undefined }));
    if (!live || (await endLive(live.key))) return true;
    // The server still has the copy, so keep the link: without it there'd be no way to try again.
    setProject((p) => (p.live ? p : { ...p, live }));
    return false;
  };
  const { mix, notes } = project;
  const stems = useMemo(() => [...project.stems].sort((a, b) => a.order - b.order), [project.stems]);
  const stemById = useMemo(() => new Map(stems.map((s) => [s.id, s])), [stems]);

  // Debounced save whenever the project changes.
  const first = useRef(true);
  const unsaved = useRef<Project | null>(null);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    unsaved.current = project;
    const t = setTimeout(() => {
      unsaved.current = null;
      void saveProject(project);
    }, 300);
    return () => clearTimeout(t);
  }, [project]);

  // Don't lose the last edit when the editor closes or the page is hidden inside that short wait.
  useEffect(() => {
    const flush = () => {
      if (unsaved.current) void saveProject(unsaved.current);
      unsaved.current = null;
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  // Older sessions can carry per-stem volume, mute and solo from before they were removed: keep them as they were.
  useEffect(() => {
    engine.setStates(stems);
    for (const s of stems) engine.setVolume(s.id, s.volumeDb);
  }, [engine, stems]);

  useEffect(() => {
    engine.setStates(stems);
    for (const s of stems) engine.setVolume(s.id, s.volumeDb);
  }, [engine, stems]);

  useEffect(() => {
    engine.onEnded = () => setPlaying(false);
    return () => {
      engine.onEnded = undefined;
    };
  }, [engine]);

  const getTime = useCallback(() => engine.time, [engine]);
  const duration = engine.duration || mix.duration;
  const [view, setView] = useState<View>(() => fullView(duration));
  const [loop, setLoopState] = useState<Range | null>(engine.loop);
  const [listening, setListening] = useState<Listening>(engine.listening);
  const [refStatus, setRefStatus] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const refInput = useRef<HTMLInputElement>(null);
  const reference = project.reference;

  const update = useCallback((fn: (p: Project) => Project) => setProject((p) => ({ ...fn(p), updatedAt: Date.now() })), []);
  const updateNote = (id: string, patch: Partial<Note>) =>
    update((p) => ({ ...p, notes: p.notes.map((n) => (n.id === id ? { ...n, ...patch, updatedAt: Date.now() } : n)) }));
  const importNotes = (file: NotesFile) => {
    const result = mergeNotes(project, file);
    if (result.added || result.updated) update((p) => ({ ...p, notes: result.notes }));
    return result;
  };
  const deleteNote = (id: string) => update((p) => ({ ...p, notes: p.notes.filter((n) => n.id !== id) }));
  const toggle = useCallback(async () => {
    await engine.toggle();
    setPlaying(engine.playing);
  }, [engine]);

  const seek = useCallback((t: number) => engine.seek(t), [engine]);

  const addNote = useCallback(() => {
    const note: Note = {
      id: crypto.randomUUID(),
      start: selection ? selection.start : engine.time,
      end: selection ? selection.end : null,
      text: "",
      resolved: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      stemId: null,
    };
    update((p) => ({ ...p, notes: [...p.notes, note] }));
    setActiveNoteId(note.id);
    setFocusNoteId(note.id);
    setSelection(null);
  }, [selection, engine, update]);

  // L: loop the selection, else the active range note. Again to stop.
  const toggleLoop = useCallback(() => {
    if (engine.loop) {
      engine.setLoop(null);
      setLoopState(null);
      return;
    }
    const active = notes.find((n) => n.id === activeNoteId && n.end !== null);
    const range = selection ?? (active ? { start: active.start, end: active.end! } : null);
    if (!range) return;
    engine.setLoop(range);
    setLoopState(engine.loop);
  }, [engine, notes, activeNoteId, selection]);

  const zoom = useCallback((factor: number) => setView((v) => zoomAround(v, factor, engine.time, duration)), [engine, duration]);

  const listen = useCallback(
    (which: Listening) => {
      engine.listen(which);
      setListening(engine.listening);
    },
    [engine],
  );

  const addReference = async (file: File) => {
    setRefStatus(`Measuring ${file.name}…`);
    try {
      const { reference: ref, buffer } = await analyseReference(file, engine);
      const next = { ...project, reference: ref, updatedAt: Date.now() };
      await saveProject(next, new Map([[REFERENCE_KEY, file]]));
      engine.setReference(buffer, matchGainDb(mix.integrated, ref.integrated));
      setProject(next);
      setListening(engine.listening);
      setRefStatus(null);
    } catch (e) {
      console.warn(e);
      setRefStatus("Couldn't read that file. Try WAV, AIFF, FLAC or MP3.");
    }
  };

  const removeReference = async () => {
    engine.setReference(null);
    setListening(engine.listening);
    update((p) => ({ ...p, reference: undefined }));
    await deleteAudio(project.id, REFERENCE_KEY);
  };

  // Keyboard: see the shortcuts footer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing =
        el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && ["text", "number", "search"].includes((el as HTMLInputElement).type));
      if (typing) {
        if (e.key === "Escape") el.blur();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (embedded && !rootRef.current?.contains(el)) return;
      // Arrows belong to a focused volume slider or dropdown.
      const control = el.tagName === "SELECT" || (el.tagName === "INPUT" && (el as HTMLInputElement).type === "range");
      if (control && e.key.startsWith("Arrow")) return;
      if (e.code === "Space") {
        e.preventDefault();
        void toggle();
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        addNote();
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 5;
        seek(engine.time + (e.key === "ArrowLeft" ? -step : step));
      } else if (e.key === "l" || e.key === "L") {
        toggleLoop();
      } else if (e.key === "=" || e.key === "+") {
        zoom(0.5);
      } else if (e.key === "-" || e.key === "_") {
        zoom(2);
      } else if ((e.key === "r" || e.key === "R") && !embedded && engine.hasReference) {
        listen(engine.listening === "mix" ? "ref" : "mix");
      } else if (e.key === "Home") {
        seek(0);
      } else if (e.key === "Escape") {
        setSelection(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, addNote, seek, engine, embedded, toggleLoop, zoom, listen]);

  // Inside a journal the page can scroll away from the player: stop it when the audit goes.
  useEffect(() => (embedded ? () => engine.pause() : undefined), [embedded, engine]);

  const sorted = useMemo(() => [...notes].sort((a, b) => a.start - b.start), [notes]);

  const jumpToNote = (id: string) => {
    const n = notes.find((x) => x.id === id);
    if (!n) return;
    setActiveNoteId(id);
    seek(n.start);
    document.getElementById(`note-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  const shown = sorted
    .map((n, i) => ({ n, num: i + 1 }))
    .filter(({ n }) => !query.trim() || n.text.toLowerCase().includes(query.trim().toLowerCase()));
  const open = notes.filter((n) => !n.resolved).length;

  return (
    <>
    {!embedded && <SiteBar />}
    <div
      ref={rootRef}
      className={`editor${embedded ? " embedded" : ""}`}
      role={embedded ? "region" : "main"}
      aria-label={embedded ? "Audio audit" : undefined}
      tabIndex={embedded ? -1 : undefined}
      onPointerDown={(e) => {
        // Give the audit the keyboard when it's clicked, without stealing focus from a field inside it.
        if (embedded && !(e.target as HTMLElement).closest("input, textarea, select, button")) rootRef.current?.focus({ preventScroll: true });
      }}
    >
      <header className="editor-head">
        {!embedded && (
          <>
            <button type="button" className="link" onClick={onClose}>
              ← Library
            </button>
            <input
              className="title-input"
              value={project.name}
              aria-label="Session name"
              onChange={(e) => update((p) => ({ ...p, name: e.target.value }))}
            />
          </>
        )}
        <dl className="stats" title="Measured on the whole file">
          <div><dt>Integrated</dt><dd>{fmtLufs(mix.integrated)} LUFS</dd></div>
          <div><dt>Max short-term</dt><dd>{fmtLufs(mix.maxShortTerm)}</dd></div>
          <div><dt>Max momentary</dt><dd>{fmtLufs(mix.maxMomentary)}</dd></div>
          <div><dt>Sample peak</dt><dd>{fmtLufs(mix.samplePeakDb)} dBFS</dd></div>
          <div><dt>Length</dt><dd>{formatTime(duration)}</dd></div>
        </dl>
        {liveStatus && <LivePill status={liveStatus} />}
        <ShareMenu project={project} onMerge={importNotes} onStartLive={startLive} onStopLive={stopLive} />
      </header>

      {warnings.map((w) => (
        <p key={w} className="warning" role="status">
          <span>{w}</span>
          <button type="button" className="link" aria-label="Dismiss warning" onClick={() => setWarnings((ws) => ws.filter((x) => x !== w))}>
            Dismiss
          </button>
        </p>
      ))}

      <section className="panel">
        <Timeline
          mix={mix}
          stems={stems}
          duration={duration}
          notes={sorted}
          getTime={getTime}
          selection={selection}
          activeNoteId={activeNoteId}
          focusedLane={focusedLane}
          view={view}
          onView={setView}
          loop={loop}
          onReference={listening === "ref"}
          onSeek={seek}
          onSelect={setSelection}
          onNoteClick={jumpToNote}
          onFocusLane={setFocusedLane}
        />
        <div className="transport">
          <button type="button" className="btn primary" onClick={() => void toggle()} aria-label={playing ? "Pause" : "Play"}>
            {playing ? "Pause" : "Play"}
          </button>
          <Clock getTime={getTime} duration={duration} />
          <span className="hint">
            {selection
              ? `Selected ${formatTime(selection.start, true)}–${formatTime(selection.end, true)}`
              : "Click to seek · drag to select a range"}
          </span>
          <span className="legend" aria-label="Colour key">
            <i style={{ background: "rgb(235,60,50)" }} />low
            <i style={{ background: "rgb(50,200,80)" }} />mid
            <i style={{ background: "rgb(60,120,245)" }} />high
          </span>
          <button
            type="button"
            className="btn"
            aria-pressed={loop !== null}
            disabled={!loop && !selection && !notes.some((n) => n.id === activeNoteId && n.end !== null)}
            title={loop ? "Stop looping" : "Loop the selected range"}
            onClick={toggleLoop}
          >
            {loop ? `Looping ${formatTime(loop.start, true)}–${formatTime(loop.end, true)}` : "Loop"} <kbd>L</kbd>
          </button>
          <button type="button" className="btn" onClick={addNote}>
            Add note <kbd>C</kbd>
          </button>
        </div>
        {!embedded && <div className="ref-bar">
          {reference ? (
            <>
              <span className="ab" role="group" aria-label="Listen to">
                <button type="button" className="ab-opt" aria-pressed={listening === "mix"} onClick={() => listen("mix")}>
                  mix
                </button>
                <button type="button" className="ab-opt" aria-pressed={listening === "ref"} onClick={() => listen("ref")}>
                  reference
                </button>
              </span>
              <kbd>R</kbd>
              <span className="ref-name" title={reference.fileName}>
                {reference.name}
              </span>
              <span className="ref-match" title="The reference is turned up or down so it plays as loud as the mix (integrated LUFS)">
                {formatMatch(engine.refMatchDb)} to match
              </span>
              <button type="button" className="link" onClick={() => void removeReference()}>
                Remove
              </button>
            </>
          ) : (
            <button type="button" className="link" onClick={() => refInput.current?.click()}>
              + Add a reference track to compare against
            </button>
          )}
          {refStatus && <span className="ref-status">{refStatus}</span>}
          <input
            ref={refInput}
            type="file"
            accept={AUDIO_ACCEPT}
            hidden
            data-testid="reference-input"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void addReference(f);
            }}
          />
        </div>}
      </section>

      <section className="notes" aria-label="Notes">
        <div className="notes-head">
          <h2>Notes</h2>
          <span className="muted">{notes.length ? `${open} open · ${notes.length - open} resolved` : ""}</span>
          {notes.length > 0 && (
            <input
              type="search"
              className="note-search"
              placeholder="search notes"
              aria-label="Search notes"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          )}
        </div>
        {sorted.length === 0 ? (
          <p className="empty">
            Press <kbd>C</kbd> while listening to drop a note at the playhead, or drag across the waveform to note a range.
          </p>
        ) : shown.length === 0 ? (
          <p className="empty">
            {query.trim() ? `No notes match “${query.trim()}”.` : "No notes yet."}
          </p>
        ) : (
          <ol className="note-list">
            {shown.map(({ n, num }) => (
              <li
                key={n.id}
                id={`note-${n.id}`}
                className={`note${n.id === activeNoteId ? " active" : ""}${n.resolved ? " resolved" : ""}`}
                onFocus={() => setActiveNoteId(n.id)}
              >
                <span className="note-index">{num}</span>
                <button type="button" className="note-time" onClick={() => jumpToNote(n.id)}>
                  {formatTime(n.start, true)}
                  {n.end !== null && `–${formatTime(n.end, true)}`}
                </button>
                {n.stemId !== null && stemById.has(n.stemId) && <span className="note-stem">{stemById.get(n.stemId)!.name}</span>}
                <AutoTextarea
                  value={n.text}
                  autoFocus={n.id === focusNoteId}
                  placeholder="Vocal's harsh on the S's here"
                  onChange={(text) => updateNote(n.id, { text })}
                />
                <label className="note-check">
                  <input type="checkbox" checked={n.resolved} onChange={(e) => updateNote(n.id, { resolved: e.target.checked })} />
                  Done
                </label>
                <button type="button" className="link danger" onClick={() => deleteNote(n.id)} aria-label={`Delete note ${num}`}>
                  Delete
                </button>
              </li>
            ))}
          </ol>
        )}
      </section>

      <footer className="shortcuts muted">
        <span><kbd>Space</kbd> play/pause</span>
        <span><kbd>C</kbd> add note</span>
        <span><kbd>←</kbd><kbd>→</kbd> 5 s</span>
        <span><kbd>Shift</kbd>+<kbd>←</kbd><kbd>→</kbd> 1 s</span>
        <span><kbd>L</kbd> loop selection</span>
        <span><kbd>=</kbd><kbd>-</kbd> zoom</span>
        <span><kbd>Ctrl</kbd>+scroll zoom · <kbd>Shift</kbd>+scroll move</span>
        {!embedded && <span><kbd>R</kbd> mix / reference</span>}
        <span><kbd>Home</kbd> start</span>
        <span><kbd>Esc</kbd> clear selection</span>
      </footer>
    </div>
    </>
  );
}

const formatMatch = (db: number) => `${db > 0 ? "+" : db < 0 ? "−" : "±"}${Math.abs(db).toFixed(1)} dB`;

function Clock({ getTime, duration }: { getTime: () => number; duration: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      if (ref.current) ref.current.textContent = `${formatTime(getTime(), true)} / ${formatTime(duration)}`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [getTime, duration]);
  return <span ref={ref} className="clock" />;
}

function AutoTextarea({
  value,
  onChange,
  autoFocus,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  autoFocus?: boolean;
  placeholder?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useFitHeight(ref, value);
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  return (
    <textarea
      ref={ref}
      rows={1}
      className="note-text"
      value={value}
      placeholder={placeholder}
      aria-label="Note"
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function LivePill({ status }: { status: LiveStatus }) {
  const text =
    status.kind === "synced" ? "Live · synced" : status.kind === "syncing" ? "Live · syncing" : status.kind === "offline" ? `Live · ${status.message}` : "Live link ended";
  const title = status.kind === "synced" ? `Last synced ${new Date(status.at).toLocaleTimeString()}` : undefined;
  return (
    <span className={`live-pill ${status.kind}`} role="status" title={title} data-testid="live-status">
      {text}
    </span>
  );
}

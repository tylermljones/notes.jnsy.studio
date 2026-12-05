"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Note, Project, Stem } from "@/lib/db";
import { saveProject } from "@/lib/db";
import { formatTime, type Engine } from "@/lib/engine";
import { audibleStems } from "@/lib/stems";
import { mergeNotes, type NotesFile } from "@/lib/exchange";
import { ShareMenu } from "./ShareMenu";
import { MIX, Timeline, type LaneId, type Selection } from "./Timeline";

type Props = {
  project: Project;
  engine: Engine;
  /** Shown once as dismissible banners (short stems, memory). */
  warnings: string[];
  onClose: () => void;
};

const fmtLufs = (v: number) => (isFinite(v) ? `${v.toFixed(1).replace("-", "−")}` : "—");

/** A boolean UI preference kept in localStorage. */
function useStoredFlag(key: string, initial: boolean) {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    const v = localStorage.getItem(key);
    if (v !== null) setValue(v === "1");
  }, [key]);
  const set = useCallback(
    (next: boolean) => {
      setValue(next);
      localStorage.setItem(key, next ? "1" : "0");
    },
    [key],
  );
  return [value, set] as const;
}

/** "all", "mix" or a stem id. */
type Filter = string;

export function Editor({ project: initial, engine, warnings: initialWarnings, onClose }: Props) {
  const [project, setProject] = useState(initial);
  const [playing, setPlaying] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [focusedLane, setFocusedLane] = useState<LaneId | null>(null);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [focusNoteId, setFocusNoteId] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [warnings, setWarnings] = useState(initialWarnings);
  const [collapsed, setCollapsed] = useStoredFlag("stemNotes.collapsed", false);
  const [soloOnJump, setSoloOnJump] = useStoredFlag("stemNotes.soloOnJump", false);
  const { mix, notes } = project;
  const stems = useMemo(() => [...project.stems].sort((a, b) => a.order - b.order), [project.stems]);
  const audible = useMemo(() => audibleStems(stems), [stems]);
  const stemById = useMemo(() => new Map(stems.map((s) => [s.id, s])), [stems]);

  // Debounced save whenever the project changes.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => void saveProject(project), 300);
    return () => clearTimeout(t);
  }, [project]);

  // Keep the engine's mute, solo and volume in step with the saved stem state.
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

  const update = useCallback((fn: (p: Project) => Project) => setProject((p) => ({ ...fn(p), updatedAt: Date.now() })), []);
  const updateNote = (id: string, patch: Partial<Note>) =>
    update((p) => ({ ...p, notes: p.notes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }));
  const importNotes = (file: NotesFile) => {
    const result = mergeNotes(project, file);
    if (result.added || result.updated) update((p) => ({ ...p, notes: result.notes }));
    return result;
  };
  const deleteNote = (id: string) => update((p) => ({ ...p, notes: p.notes.filter((n) => n.id !== id) }));
  const updateStems = useCallback(
    (fn: (s: Stem) => Stem) => update((p) => ({ ...p, stems: p.stems.map(fn) })),
    [update],
  );
  const updateStem = useCallback(
    (id: string, patch: Partial<Stem>) => updateStems((s) => (s.id === id ? { ...s, ...patch } : s)),
    [updateStems],
  );
  const toggleMute = useCallback((id: string) => updateStems((s) => (s.id === id ? { ...s, muted: !s.muted } : s)), [updateStems]);
  const toggleSolo = useCallback((id: string) => updateStems((s) => (s.id === id ? { ...s, soloed: !s.soloed } : s)), [updateStems]);
  const clearSolos = useCallback(() => updateStems((s) => ({ ...s, soloed: false })), [updateStems]);
  const resetAll = useCallback(() => updateStems((s) => ({ ...s, soloed: false, muted: false })), [updateStems]);

  const toggle = useCallback(async () => {
    await engine.toggle();
    setPlaying(engine.playing);
  }, [engine]);

  const seek = useCallback((t: number) => engine.seek(t), [engine]);

  const addNote = useCallback(() => {
    // The lane the selection started in wins, then the focused lane, else the whole mix.
    const lane = selection?.lane ?? focusedLane;
    const note: Note = {
      id: crypto.randomUUID(),
      start: selection ? selection.start : engine.time,
      end: selection ? selection.end : null,
      text: "",
      resolved: false,
      createdAt: Date.now(),
      stemId: lane && lane !== MIX && stemById.has(lane) ? lane : null,
    };
    update((p) => ({ ...p, notes: [...p.notes, note] }));
    setActiveNoteId(note.id);
    setFocusNoteId(note.id);
    setSelection(null);
  }, [selection, focusedLane, engine, stemById, update]);

  // Lanes reachable with ↑/↓: the mix, then the stems unless they're collapsed.
  const laneOrder = useMemo(() => [MIX, ...(collapsed ? [] : stems.map((s) => s.id))], [collapsed, stems]);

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
      // Arrows belong to a focused volume slider or dropdown.
      const control = el.tagName === "SELECT" || (el.tagName === "INPUT" && (el as HTMLInputElement).type === "range");
      if (control && e.key.startsWith("Arrow")) return;
      const stemFocused = focusedLane && focusedLane !== MIX && stemById.has(focusedLane) ? focusedLane : null;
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
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const i = focusedLane ? laneOrder.indexOf(focusedLane) : -1;
        const next = e.key === "ArrowUp" ? Math.max(0, i - 1) : Math.min(laneOrder.length - 1, i + 1);
        setFocusedLane(laneOrder[next]);
      } else if (e.key === "m" || e.key === "M") {
        if (stemFocused) toggleMute(stemFocused);
      } else if ((e.key === "s" || e.key === "S") && e.shiftKey) {
        clearSolos();
      } else if (e.key === "s" || e.key === "S") {
        if (stemFocused) toggleSolo(stemFocused);
      } else if (e.key === "0") {
        resetAll();
      } else if (e.key === "Home") {
        seek(0);
      } else if (e.key === "Escape") {
        setSelection(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, addNote, seek, engine, focusedLane, laneOrder, stemById, toggleMute, toggleSolo, clearSolos, resetAll]);

  const sorted = useMemo(() => [...notes].sort((a, b) => a.start - b.start), [notes]);

  const jumpToNote = (id: string) => {
    const n = notes.find((x) => x.id === id);
    if (!n) return;
    if (soloOnJump) {
      // Solo the note's stem (or clear solos for a mix note) before seeking, so you hear what it's about.
      updateStems((s) => ({ ...s, soloed: n.stemId !== null && s.id === n.stemId }));
    }
    setActiveNoteId(id);
    seek(n.start);
    document.getElementById(`note-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  const shown = sorted
    .map((n, i) => ({ n, num: i + 1 }))
    .filter(({ n }) => filter === "all" || (filter === MIX ? n.stemId === null : n.stemId === filter));
  const open = notes.filter((n) => !n.resolved).length;
  const laneLabel = (stemId: string | null) => (stemId === null ? "mix" : stemById.get(stemId)?.name ?? "mix");

  return (
    <main className="editor">
      <header className="editor-head">
        <button type="button" className="link" onClick={onClose}>
          ← Library
        </button>
        <input
          className="title-input"
          value={project.name}
          aria-label="Session name"
          onChange={(e) => update((p) => ({ ...p, name: e.target.value }))}
        />
        <dl className="stats" title="Measured on the sum of the stems">
          <div><dt>Integrated</dt><dd>{fmtLufs(mix.integrated)} LUFS</dd></div>
          <div><dt>Max short-term</dt><dd>{fmtLufs(mix.maxShortTerm)}</dd></div>
          <div><dt>Max momentary</dt><dd>{fmtLufs(mix.maxMomentary)}</dd></div>
          <div><dt>Sample peak</dt><dd>{fmtLufs(mix.samplePeakDb)} dBFS</dd></div>
          <div><dt>Length</dt><dd>{formatTime(duration)}</dd></div>
          <div><dt>Stems</dt><dd>{stems.length} {stems.length === 1 ? "stem" : "stems"}</dd></div>
        </dl>
        <ShareMenu project={project} onMerge={importNotes} />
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
          collapsed={collapsed}
          audible={audible}
          onSeek={seek}
          onSelect={setSelection}
          onNoteClick={jumpToNote}
          onFocusLane={setFocusedLane}
          onToggleCollapsed={() => {
            if (!collapsed && focusedLane !== MIX) setFocusedLane(null);
            setCollapsed(!collapsed);
          }}
          onStemChange={updateStem}
          onToggleMute={toggleMute}
          onToggleSolo={toggleSolo}
        />
        <div className="transport">
          <button type="button" className="btn primary" onClick={() => void toggle()} aria-label={playing ? "Pause" : "Play"}>
            {playing ? "Pause" : "Play"}
          </button>
          <Clock getTime={getTime} duration={duration} />
          <span className="hint">
            {selection
              ? `Selected ${formatTime(selection.start, true)}–${formatTime(selection.end, true)} on ${laneLabel(selection.lane === MIX ? null : selection.lane)}`
              : "Click to seek · drag to select a range"}
          </span>
          <span className="legend" aria-label="Colour key">
            <i style={{ background: "rgb(235,60,50)" }} />low
            <i style={{ background: "rgb(50,200,80)" }} />mid
            <i style={{ background: "rgb(60,120,245)" }} />high
          </span>
          <button type="button" className="btn" onClick={addNote}>
            Add note <kbd>C</kbd>
          </button>
        </div>
      </section>

      <section className="notes" aria-label="Notes">
        <div className="notes-head">
          <h2>Notes</h2>
          <span className="muted">{notes.length ? `${open} open · ${notes.length - open} resolved` : ""}</span>
          <label className="note-check solo-jump" title="Clicking a stem note's time solos that stem. A mix note clears solos.">
            <input type="checkbox" checked={soloOnJump} onChange={(e) => setSoloOnJump(e.target.checked)} />
            Solo on jump
          </label>
        </div>
        {notes.length > 0 && stems.length > 0 && (
          <div className="note-filter" role="group" aria-label="Filter notes">
            {[{ id: "all", name: "all" }, { id: MIX, name: "mix" }, ...stems].map((f, i) => (
              <span key={f.id}>
                {i > 0 && <span className="sep"> · </span>}
                <button type="button" className="link" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                  {f.name}
                </button>
              </span>
            ))}
          </div>
        )}
        {sorted.length === 0 ? (
          <p className="empty">
            Press <kbd>C</kbd> while listening to drop a note at the playhead, or drag across a lane to note a range. Notes go on the lane
            you last clicked.
          </p>
        ) : shown.length === 0 ? (
          <p className="empty">No notes on {laneLabel(filter === MIX ? null : filter)} yet.</p>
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
                <select
                  className="note-stem"
                  aria-label={`Stem for note ${num}`}
                  value={n.stemId ?? MIX}
                  onChange={(e) => updateNote(n.id, { stemId: e.target.value === MIX ? null : e.target.value })}
                >
                  <option value={MIX}>mix</option>
                  {stems.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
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
        <span><kbd>↑</kbd><kbd>↓</kbd> lane focus</span>
        <span><kbd>M</kbd> mute</span>
        <span><kbd>S</kbd> solo</span>
        <span><kbd>Shift</kbd>+<kbd>S</kbd> clear solos</span>
        <span><kbd>0</kbd> unmute and unsolo all</span>
        <span><kbd>Home</kbd> start</span>
        <span><kbd>Esc</kbd> clear selection</span>
      </footer>
    </main>
  );
}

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
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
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

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Note, Project } from "@/lib/db";
import { saveProject } from "@/lib/db";
import { formatTime, type Player } from "@/lib/player";
import { Waveform, type Range } from "./Waveform";

type Props = {
  project: Project;
  player: Player;
  onClose: () => void;
};

const fmtLufs = (v: number) => (isFinite(v) ? `${v.toFixed(1).replace("-", "−")}` : "—");

export function Editor({ project: initial, player, onClose }: Props) {
  const [project, setProject] = useState(initial);
  const [playing, setPlaying] = useState(false);
  const [selection, setSelection] = useState<Range | null>(null);
  const [activeNoteId, setActiveNoteId] = useState<string | null>(null);
  const [focusNoteId, setFocusNoteId] = useState<string | null>(null);
  const { analysis, notes } = project;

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

  useEffect(() => {
    player.onEnded = () => setPlaying(false);
    return () => {
      player.onEnded = undefined;
    };
  }, [player]);

  const getTime = useCallback(() => player.time, [player]);

  const update = (fn: (p: Project) => Project) => setProject((p) => ({ ...fn(p), updatedAt: Date.now() }));
  const updateNote = (id: string, patch: Partial<Note>) =>
    update((p) => ({ ...p, notes: p.notes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }));
  const deleteNote = (id: string) => update((p) => ({ ...p, notes: p.notes.filter((n) => n.id !== id) }));

  const toggle = useCallback(async () => {
    await player.toggle();
    setPlaying(player.playing);
  }, [player]);

  const seek = useCallback((t: number) => player.seek(t), [player]);

  const addNote = useCallback(() => {
    const note: Note = {
      id: crypto.randomUUID(),
      start: selection ? selection.start : player.time,
      end: selection ? selection.end : null,
      text: "",
      resolved: false,
      createdAt: Date.now(),
    };
    update((p) => ({ ...p, notes: [...p.notes, note] }));
    setActiveNoteId(note.id);
    setFocusNoteId(note.id);
    setSelection(null);
  }, [selection, player]);

  // Keyboard: space play/pause, C add note, arrows nudge, Esc clear selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && (el as HTMLInputElement).type === "text");
      if (typing) {
        if (e.key === "Escape") el.blur();
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.code === "Space") {
        e.preventDefault();
        void toggle();
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        addNote();
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        const step = e.shiftKey ? 1 : 5;
        seek(player.time + (e.key === "ArrowLeft" ? -step : step));
      } else if (e.key === "Home") {
        seek(0);
      } else if (e.key === "Escape") {
        setSelection(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle, addNote, seek, player]);

  const jumpToNote = (id: string) => {
    const n = notes.find((x) => x.id === id);
    if (!n) return;
    setActiveNoteId(id);
    seek(n.start);
    document.getElementById(`note-${id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  };

  const sorted = [...notes].sort((a, b) => a.start - b.start);
  const open = notes.filter((n) => !n.resolved).length;

  return (
    <main className="editor">
      <header className="editor-head">
        <button type="button" className="link" onClick={onClose}>
          ← Library
        </button>
        <input
          className="title-input"
          value={project.name}
          aria-label="Track name"
          onChange={(e) => update((p) => ({ ...p, name: e.target.value }))}
        />
        <dl className="stats">
          <div><dt>Integrated</dt><dd>{fmtLufs(analysis.integrated)} LUFS</dd></div>
          <div><dt>Max short-term</dt><dd>{fmtLufs(analysis.maxShortTerm)}</dd></div>
          <div><dt>Max momentary</dt><dd>{fmtLufs(analysis.maxMomentary)}</dd></div>
          <div><dt>Sample peak</dt><dd>{fmtLufs(analysis.samplePeakDb)} dBFS</dd></div>
          <div><dt>Length</dt><dd>{formatTime(analysis.duration)}</dd></div>
        </dl>
      </header>

      <section className="panel">
        <Waveform
          analysis={analysis}
          notes={notes}
          getTime={getTime}
          selection={selection}
          activeNoteId={activeNoteId}
          onSeek={seek}
          onSelect={setSelection}
          onNoteClick={jumpToNote}
        />
        <div className="transport">
          <button type="button" className="btn primary" onClick={() => void toggle()} aria-label={playing ? "Pause" : "Play"}>
            {playing ? "Pause" : "Play"}
          </button>
          <Clock getTime={getTime} duration={analysis.duration} />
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
          <button type="button" className="btn" onClick={addNote}>
            Add note <kbd>C</kbd>
          </button>
        </div>
      </section>

      <section className="notes" aria-label="Notes">
        <div className="notes-head">
          <h2>Notes</h2>
          <span className="muted">{notes.length ? `${open} open · ${notes.length - open} resolved` : ""}</span>
        </div>
        {sorted.length === 0 ? (
          <p className="empty">
            Press <kbd>C</kbd> while listening to drop a note at the playhead, or drag across the waveform to note a range.
          </p>
        ) : (
          <ol className="note-list">
            {sorted.map((n, i) => (
              <li
                key={n.id}
                id={`note-${n.id}`}
                className={`note${n.id === activeNoteId ? " active" : ""}${n.resolved ? " resolved" : ""}`}
                onFocus={() => setActiveNoteId(n.id)}
              >
                <span className="note-index">{i + 1}</span>
                <button type="button" className="note-time" onClick={() => jumpToNote(n.id)}>
                  {formatTime(n.start, true)}
                  {n.end !== null && `–${formatTime(n.end, true)}`}
                </button>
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
                <button type="button" className="link danger" onClick={() => deleteNote(n.id)} aria-label={`Delete note ${i + 1}`}>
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

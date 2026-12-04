"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { bandColour, bandReferences, type Analysis } from "@/lib/dsp";
import type { Note, Stem } from "@/lib/db";
import { formatTime } from "@/lib/engine";
import { clampVolumeDb, KIND_COLOURS, STEM_KINDS } from "@/lib/stems";

/** Loudness scale: waveform height is plotted in LUFS, so the reference lines read directly against it. */
const SCALE_FLOOR = -42;
const SCALE_TOP = 0;
const LUFS_LINES = [-6, -9, -14, -23];
const COLOUR_SPREAD = 1;
export const MIX_HEIGHT = 200;
export const STEM_HEIGHT = 56;
const MIX_PAD = 6;
const STEM_PAD = 3;
/** Lanes beyond this scroll inside the panel. */
const VISIBLE_STEMS = 8;

/** "mix" or a stem id. */
export type LaneId = string;
export const MIX: LaneId = "mix";
export type Selection = { start: number; end: number; lane: LaneId };

const yFor = (lufs: number, h: number, pad: number) => {
  const half = h / 2 - pad;
  const k = (Math.max(SCALE_FLOOR, Math.min(SCALE_TOP, lufs)) - SCALE_FLOOR) / (SCALE_TOP - SCALE_FLOOR);
  return k * half;
};

/** One canvas, one Analysis: LUFS lines behind, RGB waveform on top. No interaction. */
type BandRefs = ReturnType<typeof bandReferences>;

function WaveLane({ analysis, colourRefs, faint, pad }: { analysis: Analysis; colourRefs: BandRefs; faint?: boolean; pad: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const ref = colourRefs;

  useEffect(() => {
    const el = canvasRef.current!;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !size.w) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(size.w * dpr);
    const H = Math.round(size.h * dpr);
    canvas.width = W;
    canvas.height = H;
    const g = canvas.getContext("2d")!;
    const css = getComputedStyle(canvas);
    const lineColour = css.getPropertyValue("--scale-line").trim() || "rgba(128,128,128,.35)";
    const strongLine = css.getPropertyValue("--scale-line-strong").trim() || lineColour;
    g.clearRect(0, 0, W, H);
    const mid = H / 2;
    const p = pad * dpr;

    g.lineWidth = Math.max(1, dpr);
    g.globalAlpha = faint ? 0.5 : 1;
    for (const l of LUFS_LINES) {
      const dy = yFor(l, H, p);
      g.strokeStyle = l === -14 ? strongLine : lineColour;
      g.setLineDash(l === -14 ? [6 * dpr, 4 * dpr] : [2 * dpr, 4 * dpr]);
      for (const y of [mid - dy, mid + dy]) {
        g.beginPath();
        g.moveTo(0, Math.round(y) + 0.5);
        g.lineTo(W, Math.round(y) + 0.5);
        g.stroke();
      }
    }
    g.setLineDash([]);
    g.globalAlpha = 1;

    const { loud, lo, mid: mids, hi } = analysis;
    const n = loud.length;
    for (let x = 0; x < W; x++) {
      const s0 = Math.floor((x / W) * n);
      const s1 = Math.max(s0 + 1, Math.floor(((x + 1) / W) * n));
      let L = -Infinity, l = 0, m = 0, h = 0, c = 0;
      for (let s = s0; s < s1 && s < n; s++) if (loud[s] > L) L = loud[s];
      // Colour is averaged over a slightly wider window (~30 ms min) so it reads like rekordbox, not strobing.
      for (let s = Math.max(0, s0 - COLOUR_SPREAD); s < Math.min(n, s1 + COLOUR_SPREAD); s++, c++) {
        l += lo[s] * lo[s];
        m += mids[s] * mids[s];
        h += hi[s] * hi[s];
      }
      const dy = yFor(L, H, p);
      if (dy < 0.5) continue;
      const [r, gg, b] = bandColour(Math.sqrt(l / c), Math.sqrt(m / c), Math.sqrt(h / c), ref);
      g.fillStyle = `rgb(${r},${gg},${b})`;
      g.fillRect(x, mid - dy, 1, dy * 2);
    }
  }, [analysis, ref, size, faint, pad]);

  return <canvas ref={canvasRef} className="wave-canvas" />;
}

type Props = {
  mix: Analysis;
  stems: Stem[];
  duration: number;
  /** Notes in time order; index + 1 is the note's number. */
  notes: Note[];
  getTime: () => number;
  selection: Selection | null;
  activeNoteId: string | null;
  focusedLane: LaneId | null;
  collapsed: boolean;
  audible: Set<string>;
  onSeek: (t: number) => void;
  onSelect: (s: Selection | null) => void;
  onNoteClick: (id: string) => void;
  onFocusLane: (lane: LaneId) => void;
  onToggleCollapsed: () => void;
  onStemChange: (id: string, patch: Partial<Stem>) => void;
  onToggleMute: (id: string) => void;
  onToggleSolo: (id: string) => void;
};

/**
 * The shared timeline: owns the playhead, hover line, selection, pointer handling and ruler.
 * Lanes only draw.
 */
export function Timeline(props: Props) {
  const { mix, stems, duration, notes, getTime, selection, activeNoteId, focusedLane, collapsed, audible } = props;
  const bodyRef = useRef<HTMLDivElement>(null);
  const mixAreaRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ left: 0, top: 0, width: 0 });
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<Selection | null>(null);
  const dragStart = useRef<{ x: number; t: number; lane: LaneId } | null>(null);
  const stemName = useMemo(() => new Map(stems.map((s) => [s.id, s.name])), [stems]);
  // Stems are coloured against the mix's band levels, not their own. Normalising a bass stem to itself
  // boosts its faint treble to full scale and washes it out to white; against the mix it reads red.
  const mixRefs = useMemo(() => bandReferences(mix), [mix]);

  // The overlay (playhead, hover, selection, mix notes) sits exactly over the lanes' wave column.
  useLayoutEffect(() => {
    const measure = () => {
      const body = bodyRef.current?.getBoundingClientRect();
      const area = mixAreaRef.current?.getBoundingClientRect();
      if (body && area) setBox({ left: area.left - body.left, top: area.top - body.top, width: area.width });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (bodyRef.current) ro.observe(bodyRef.current);
    if (mixAreaRef.current) ro.observe(mixAreaRef.current);
    return () => ro.disconnect();
  }, []);

  // One frame loop for the one playhead, so the rest of the page doesn't re-render.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const el = playheadRef.current;
      if (el && box.width && duration) el.style.transform = `translateX(${(getTime() / duration) * box.width}px)`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [getTime, duration, box.width]);

  const timeAt = (el: HTMLElement, clientX: number) => {
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.min(duration, ((clientX - r.left) / r.width) * duration));
  };
  const pct = (t: number) => `${(t / duration) * 100}%`;

  // Pointer handling shared by every lane. All lanes span the same time range, so any lane's rect works.
  const laneHandlers = (lane: LaneId) => ({
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      if ((e.target as HTMLElement).closest("[data-note]")) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      dragStart.current = { x: e.clientX, t: timeAt(e.currentTarget, e.clientX), lane };
      props.onFocusLane(lane);
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => {
      const t = timeAt(e.currentTarget, e.clientX);
      setHover(t);
      const d = dragStart.current;
      if (d && Math.abs(e.clientX - d.x) > 4) setDrag({ start: Math.min(d.t, t), end: Math.max(d.t, t), lane: d.lane });
    },
    onPointerUp: (e: React.PointerEvent<HTMLDivElement>) => {
      const d = dragStart.current;
      dragStart.current = null;
      if (!d) return;
      if (drag) {
        props.onSelect(drag.end - drag.start > 0.05 ? drag : null);
        props.onSeek(drag.start);
      } else {
        props.onSelect(null);
        props.onSeek(timeAt(e.currentTarget, e.clientX));
      }
      setDrag(null);
    },
    onPointerLeave: () => setHover(null),
  });

  const shownSel = drag ?? selection;
  const numbered = notes.map((n, i) => ({ n, num: i + 1 }));
  const mixNotes = numbered.filter((x) => x.n.stemId === null);
  const stemNotes = numbered.filter((x) => x.n.stemId !== null && stemName.has(x.n.stemId));
  const noteClass = (n: Note) =>
    `wave-note${n.end !== null ? " range" : ""}${n.id === activeNoteId ? " active" : ""}${n.resolved ? " resolved" : ""}`;
  const noteStyle = (n: Note) => ({ left: pct(n.start), width: n.end !== null ? pct(n.end - n.start) : undefined });
  const noteTitle = (n: Note, lane: string) => `${formatTime(n.start)} · ${lane}${n.text ? ` · ${n.text}` : ""}`;

  return (
    <div className="tl">
      <div className="tl-bar">
        <span className="tl-caption" title="The mix lane is the sum of the stems, not the mastered bounce">
          mix (sum of stems)
        </span>
        {stems.length > 0 && (
          <button type="button" className="link tl-collapse" aria-pressed={collapsed} onClick={props.onToggleCollapsed}>
            {collapsed ? `show ${stems.length} ${stems.length === 1 ? "stem" : "stems"}` : "collapse stems"}
          </button>
        )}
      </div>

      <div className="tl-body" ref={bodyRef}>
        <div className={`tl-row tl-mix${focusedLane === MIX ? " focused" : ""}`} style={{ height: MIX_HEIGHT }}>
          <div className="wave-gutter" aria-hidden>
            {LUFS_LINES.map((l) => (
              <span key={l} className={`wave-tick${l === -14 ? " strong" : ""}${l === -9 ? " alt" : ""}`} style={{ top: MIX_HEIGHT / 2 - yFor(l, MIX_HEIGHT, MIX_PAD) }}>
                {l}
              </span>
            ))}
            <span className="wave-unit">LUFS</span>
          </div>
          <div
            ref={mixAreaRef}
            className="wave-area"
            data-lane="mix"
            role="slider"
            aria-label="Track position"
            aria-valuemin={0}
            aria-valuemax={Math.round(duration)}
            aria-valuenow={Math.round(getTime())}
            tabIndex={-1}
            {...laneHandlers(MIX)}
          >
            <WaveLane analysis={mix} colourRefs={mixRefs} pad={MIX_PAD} />
            {/* Short ticks for stem notes, so they stay visible when stems are collapsed. */}
            {stemNotes.map(({ n, num }) => (
              <button
                key={n.id}
                type="button"
                data-note
                className={`mix-tick${n.id === activeNoteId ? " active" : ""}${n.resolved ? " resolved" : ""}`}
                data-stem-name={stemName.get(n.stemId!)}
                style={{ left: pct(n.start) }}
                title={noteTitle(n, stemName.get(n.stemId!)!)}
                aria-label={`Note ${num} on ${stemName.get(n.stemId!)} at ${formatTime(n.start)}`}
                onClick={() => props.onNoteClick(n.id)}
              />
            ))}
          </div>
        </div>

        {!collapsed && stems.length > 0 && (
          <div className="tl-stems" style={{ maxHeight: VISIBLE_STEMS * STEM_HEIGHT }}>
            {stems.map((s) => (
              <div key={s.id} className={`tl-row tl-stem${focusedLane === s.id ? " focused" : ""}`} style={{ height: STEM_HEIGHT }} data-stem={s.name}>
                <StemHeader
                  stem={s}
                  audible={audible.has(s.id)}
                  onStemChange={props.onStemChange}
                  onToggleMute={props.onToggleMute}
                  onToggleSolo={props.onToggleSolo}
                  onFocusLane={props.onFocusLane}
                />
                <div className={`wave-area${audible.has(s.id) ? "" : " inaudible"}`} data-lane={s.id} {...laneHandlers(s.id)}>
                  <WaveLane analysis={s.analysis} colourRefs={mixRefs} faint pad={STEM_PAD} />
                  {stemNotes
                    .filter(({ n }) => n.stemId === s.id)
                    .map(({ n, num }) => (
                      <button
                        key={n.id}
                        data-note
                        type="button"
                        className={`${noteClass(n)} in-lane`}
                        style={noteStyle(n)}
                        onClick={() => props.onNoteClick(n.id)}
                        title={noteTitle(n, s.name)}
                        aria-label={`Note ${num} on ${s.name} at ${formatTime(n.start)}`}
                      >
                        <span className="wave-note-tab">{num}</span>
                      </button>
                    ))}
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="tl-overlay" style={{ left: box.left, top: box.top, width: box.width }}>
          {shownSel && <div className="wave-selection" style={{ left: pct(shownSel.start), width: pct(shownSel.end - shownSel.start) }} />}
          {mixNotes.map(({ n, num }) => (
            <button
              key={n.id}
              data-note
              type="button"
              className={noteClass(n)}
              style={noteStyle(n)}
              onClick={() => props.onNoteClick(n.id)}
              title={noteTitle(n, "mix")}
              aria-label={`Note ${num} at ${formatTime(n.start)}`}
            >
              <span className="wave-note-tab">{num}</span>
            </button>
          ))}
          {hover !== null && (
            <div className="wave-hover" style={{ left: pct(hover) }}>
              <span>{formatTime(hover, true)}</span>
            </div>
          )}
          <div ref={playheadRef} className="wave-playhead" />
        </div>
      </div>

      <div className="tl-row tl-ruler-row">
        <span />
        <div className="wave-ruler" aria-hidden>
          {Array.from({ length: Math.floor(duration / rulerStep(duration)) + 1 }, (_, i) => i * rulerStep(duration)).map((t) => (
            <span key={t} style={{ left: pct(t) }}>
              {formatTime(t)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

const fmtDb = (v: number) => (isFinite(v) ? v.toFixed(1).replace("-", "−") : "−∞");

function StemHeader({
  stem,
  audible,
  onStemChange,
  onToggleMute,
  onToggleSolo,
  onFocusLane,
}: { stem: Stem; audible: boolean } & Pick<Props, "onStemChange" | "onToggleMute" | "onToggleSolo" | "onFocusLane">) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(stem.name);
  const commit = () => {
    const name = draft.trim();
    if (name) onStemChange(stem.id, { name });
    setEditing(false);
  };
  const a = stem.analysis;
  return (
    <div
      className="stem-head"
      title={`${stem.name}: ${fmtDb(a.integrated)} LUFS integrated · ${fmtDb(a.samplePeakDb)} dBFS sample peak${audible ? "" : " · not audible"}`}
      onPointerDown={() => onFocusLane(stem.id)}
    >
      <div className="stem-head-row">
        <select
          className="kind-chip"
          aria-label={`Kind of ${stem.name}`}
          value={stem.kind}
          style={{ background: KIND_COLOURS[stem.kind] }}
          onChange={(e) => onStemChange(stem.id, { kind: e.target.value as Stem["kind"] })}
        >
          {STEM_KINDS.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
        {editing ? (
          <input
            className="stem-name-input"
            type="text"
            value={draft}
            autoFocus
            aria-label="Stem name"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === "Enter") commit();
              else if (e.key === "Escape") {
                setDraft(stem.name);
                setEditing(false);
              }
            }}
          />
        ) : (
          <span
            className="stem-name"
            onDoubleClick={() => {
              setDraft(stem.name);
              setEditing(true);
            }}
          >
            {stem.name}
          </span>
        )}
      </div>
      <div className="stem-head-row">
        <button type="button" className="ms mute" aria-pressed={stem.muted} aria-label={`Mute ${stem.name}`} onClick={() => onToggleMute(stem.id)}>
          M
        </button>
        <button type="button" className="ms solo" aria-pressed={stem.soloed} aria-label={`Solo ${stem.name}`} onClick={() => onToggleSolo(stem.id)}>
          S
        </button>
        <input
          className="vol"
          type="range"
          min={-60}
          max={6}
          step={0.5}
          value={stem.volumeDb}
          aria-label={`Volume of ${stem.name}`}
          aria-valuetext={`${fmtDb(stem.volumeDb)} dB`}
          title={`${fmtDb(stem.volumeDb)} dB · double-click to reset`}
          onChange={(e) => onStemChange(stem.id, { volumeDb: clampVolumeDb(Number(e.target.value)) })}
          onDoubleClick={() => onStemChange(stem.id, { volumeDb: 0 })}
        />
      </div>
    </div>
  );
}

function rulerStep(d: number) {
  if (d <= 60) return 10;
  if (d <= 240) return 30;
  if (d <= 600) return 60;
  return 120;
}

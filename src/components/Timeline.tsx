"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { bandColour, bandReferences, type Analysis } from "@/lib/dsp";
import type { Note, Stem } from "@/lib/db";
import { formatTime } from "@/lib/engine";
import { clampVolumeDb, KIND_COLOURS, STEM_KINDS } from "@/lib/stems";
import { centreOn, follow, isZoomed, panBy, rulerStep, zoomAround, type Range, type View } from "@/lib/view";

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

function WaveLane({ analysis, colourRefs, faint, pad, view }: { analysis: Analysis; colourRefs: BandRefs; faint?: boolean; pad: number; view: View }) {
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
    // Slice index for a time. Only the part of the track in view is drawn across the canvas.
    const span = view.end - view.start;
    const at = (x: number) => Math.floor((view.start + (x / W) * span) / analysis.sliceSeconds);
    for (let x = 0; x < W; x++) {
      const s0 = at(x);
      if (s0 >= n) break;
      const s1 = Math.max(s0 + 1, at(x + 1));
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
  }, [analysis, ref, size, faint, pad, view]);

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
  /** The part of the track on screen. */
  view: View;
  onView: (v: View) => void;
  loop: Range | null;
  /** True while you're hearing the reference instead of the mix. */
  onReference: boolean;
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
  const { mix, stems, duration, notes, getTime, selection, activeNoteId, focusedLane, collapsed, audible, view, loop } = props;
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

  // The latest view and callback, for listeners set up once.
  const live = useRef({ view, onView: props.onView, duration });
  live.current = { view, onView: props.onView, duration };
  const span = Math.max(1e-6, view.end - view.start);

  // One frame loop for the one playhead, so the rest of the page doesn't re-render.
  // While playing (time moving) and zoomed in, turn the page when the playhead runs off the view.
  useEffect(() => {
    let raf = 0;
    let last = getTime();
    const tick = () => {
      const t = getTime();
      const { view: v, onView, duration: d } = live.current;
      const el = playheadRef.current;
      if (el && box.width && d) {
        const x = ((t - v.start) / (v.end - v.start)) * box.width;
        el.style.transform = `translateX(${x}px)`;
        el.style.visibility = x < -1 || x > box.width + 1 ? "hidden" : "visible";
      }
      if (t !== last && !dragStart.current && isZoomed(v, d)) {
        const next = follow(v, t, d);
        if (next !== v) onView(next);
      }
      last = t;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [getTime, box.width]);

  // Ctrl (or Cmd) + wheel zooms at the pointer; Shift + wheel or a sideways swipe scrolls.
  // Attached directly, because React's wheel listener can't stop the browser zooming the page.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const area = mixAreaRef.current;
      const { view: v, onView, duration: d } = live.current;
      if (!area || !d) return;
      const r = area.getBoundingClientRect();
      const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY);
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const anchor = v.start + ((e.clientX - r.left) / r.width) * (v.end - v.start);
        onView(zoomAround(v, Math.exp(e.deltaY * 0.004), anchor, d));
      } else if ((e.shiftKey || sideways) && isZoomed(v, d)) {
        e.preventDefault();
        const delta = sideways ? e.deltaX : e.deltaY;
        onView(panBy(v, (delta / r.width) * (v.end - v.start), d));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const timeAt = (el: HTMLElement, clientX: number) => {
    const r = el.getBoundingClientRect();
    return Math.max(0, Math.min(duration, view.start + ((clientX - r.left) / r.width) * span));
  };
  const pct = (t: number) => `${((t - view.start) / span) * 100}%`;
  const wpct = (dt: number) => `${(dt / span) * 100}%`;
  /** A range clipped to the view, or null if none of it shows. */
  const clip = (start: number, end: number) => {
    const a = Math.max(start, view.start);
    const b = Math.min(end, view.end);
    return b > a ? { left: pct(a), width: wpct(b - a) } : null;
  };
  const inView = (n: Note) => (n.end === null ? n.start >= view.start && n.start <= view.end : n.end >= view.start && n.start <= view.end);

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
  const numbered = notes.map((n, i) => ({ n, num: i + 1 })).filter(({ n }) => inView(n));
  const mixNotes = numbered.filter((x) => x.n.stemId === null);
  const stemNotes = numbered.filter((x) => x.n.stemId !== null && stemName.has(x.n.stemId));
  const noteClass = (n: Note) =>
    `wave-note${n.end !== null ? " range" : ""}${n.id === activeNoteId ? " active" : ""}${n.resolved ? " resolved" : ""}`;
  // A range that starts before the view is drawn from the view's left edge.
  const noteStyle = (n: Note) => (n.end !== null ? clip(n.start, n.end) ?? undefined : { left: pct(n.start) });
  const selStyle = shownSel ? clip(shownSel.start, shownSel.end) : null;
  const loopStyle = loop ? clip(loop.start, loop.end) : null;
  const step = rulerStep(span);
  const ticks: number[] = [];
  for (let t = Math.ceil(view.start / step) * step; t <= view.end + 1e-6; t += step) ticks.push(t);
  const zoomed = isZoomed(view, duration);
  const noteTitle = (n: Note, lane: string) => `${formatTime(n.start)} · ${lane}${n.text ? ` · ${n.text}` : ""}`;

  return (
    <div className={`tl${props.onReference ? " on-reference" : ""}`}>
      <div className="tl-bar">
        <span className="tl-caption" title="The mix lane is the sum of the stems, not the mastered bounce">
          mix (sum of stems)
        </span>
        {zoomed && (
          <button type="button" className="link tl-fit" onClick={() => props.onView({ start: 0, end: duration })}>
            show whole track
          </button>
        )}
        {stems.length > 0 && (
          <button type="button" className="link tl-collapse" aria-pressed={collapsed} onClick={props.onToggleCollapsed}>
            {collapsed ? `show ${stems.length} ${stems.length === 1 ? "stem" : "stems"}` : "collapse stems"}
          </button>
        )}
      </div>

      <div className="tl-body" id="timeline" ref={bodyRef}>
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
            <WaveLane analysis={mix} colourRefs={mixRefs} pad={MIX_PAD} view={view} />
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
                  <WaveLane analysis={s.analysis} colourRefs={mixRefs} faint pad={STEM_PAD} view={view} />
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
          {loopStyle && <div className="wave-loop" data-testid="loop-band" style={loopStyle} />}
          {selStyle && <div className="wave-selection" style={selStyle} />}
          {props.onReference && <div className="wave-ref-label">listening to the reference · R for the mix</div>}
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
          {ticks.map((t) => (
            <span key={t} className={t - view.start < span * 0.01 ? "edge" : undefined} style={{ left: pct(t) }}>
              {formatTime(t)}
            </span>
          ))}
        </div>
      </div>
      {zoomed && <Overview view={view} duration={duration} onView={props.onView} />}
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

/** A thin strip for the whole track, with the visible part marked. Click or drag to move around. */
function Overview({ view, duration, onView }: { view: View; duration: number; onView: (v: View) => void }) {
  const at = (el: HTMLElement, clientX: number) => {
    const r = el.getBoundingClientRect();
    return ((clientX - r.left) / r.width) * duration;
  };
  return (
    <div className="tl-row tl-overview-row">
      <span />
      <div
        className="tl-overview"
        role="scrollbar"
        aria-label="Visible part of the track"
        aria-controls="timeline"
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(view.start)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          onView(centreOn(view, at(e.currentTarget, e.clientX), duration));
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) onView(centreOn(view, at(e.currentTarget, e.clientX), duration));
        }}
      >
        <div className="tl-overview-window" style={{ left: `${(view.start / duration) * 100}%`, width: `${((view.end - view.start) / duration) * 100}%` }} />
      </div>
    </div>
  );
}

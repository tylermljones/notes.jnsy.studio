"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { bandColour, bandReferences, type Analysis } from "@/lib/dsp";
import type { Note } from "@/lib/db";
import { formatTime } from "@/lib/player";

/** Loudness scale: waveform height is plotted in LUFS, so the reference lines read directly against it. */
const SCALE_FLOOR = -42;
const SCALE_TOP = 0;
const LUFS_LINES = [-6, -9, -14, -23];
const PAD = 6;
const COLOUR_SPREAD = 1;

export type Range = { start: number; end: number };

type Props = {
  analysis: Analysis;
  notes: Note[];
  getTime: () => number;
  selection: Range | null;
  activeNoteId: string | null;
  onSeek: (t: number) => void;
  onSelect: (r: Range | null) => void;
  onNoteClick: (id: string) => void;
};

export function Waveform({ analysis, notes, getTime, selection, activeNoteId, onSeek, onSelect, onNoteClick }: Props) {
  const areaRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState<Range | null>(null);
  const [theme, setTheme] = useState(0);
  const dragStart = useRef<{ x: number; t: number } | null>(null);
  const duration = analysis.duration;
  const ref = useMemo(() => bandReferences(analysis), [analysis]);

  const yFor = (lufs: number, h: number) => {
    const half = h / 2 - PAD;
    const k = (Math.max(SCALE_FLOOR, Math.min(SCALE_TOP, lufs)) - SCALE_FLOOR) / (SCALE_TOP - SCALE_FLOOR);
    return k * half;
  };

  // Track size and colour-scheme changes.
  useEffect(() => {
    const el = areaRef.current!;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onScheme = () => setTheme((n) => n + 1);
    mq.addEventListener("change", onScheme);
    return () => {
      ro.disconnect();
      mq.removeEventListener("change", onScheme);
    };
  }, []);

  // Static layer: LUFS lines behind, RGB waveform on top.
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

    g.lineWidth = Math.max(1, dpr);
    for (const l of LUFS_LINES) {
      const dy = yFor(l, H);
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
      const dy = yFor(L, H);
      if (dy < 0.5) continue;
      const [r, gg, b] = bandColour(Math.sqrt(l / c), Math.sqrt(m / c), Math.sqrt(h / c), ref);
      g.fillStyle = `rgb(${r},${gg},${b})`;
      g.fillRect(x, mid - dy, 1, dy * 2);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis, ref, size, theme]);

  // Playhead runs on its own frame loop so the rest of the page doesn't re-render.
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const el = playheadRef.current;
      if (el && size.w) el.style.transform = `translateX(${(getTime() / duration) * size.w}px)`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [getTime, duration, size.w]);

  const timeAt = (clientX: number) => {
    const r = areaRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(duration, ((clientX - r.left) / r.width) * duration));
  };
  const pct = (t: number) => `${(t / duration) * 100}%`;

  const onPointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest("[data-note]")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStart.current = { x: e.clientX, t: timeAt(e.clientX) };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const t = timeAt(e.clientX);
    setHover(t);
    const d = dragStart.current;
    if (d && Math.abs(e.clientX - d.x) > 4) setDrag({ start: Math.min(d.t, t), end: Math.max(d.t, t) });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragStart.current;
    dragStart.current = null;
    if (!d) return;
    if (drag) {
      onSelect(drag.end - drag.start > 0.05 ? drag : null);
      onSeek(drag.start);
    } else {
      onSelect(null);
      onSeek(timeAt(e.clientX));
    }
    setDrag(null);
  };

  const shownSel = drag ?? selection;
  const sorted = [...notes].sort((a, b) => a.start - b.start);

  return (
    <div className="wave">
      <div className="wave-gutter" aria-hidden>
        
        {size.h > 0 &&
          LUFS_LINES.map((l) => (
            <span key={l} className={`wave-tick${l === -14 ? " strong" : ""}${l === -9 ? " alt" : ""}`} style={{ top: size.h / 2 - yFor(l, size.h) }}>
              {l}
            </span>
          ))}
      </div>
      <div
        ref={areaRef}
        className="wave-area"
        role="slider"
        aria-label="Track position"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration)}
        aria-valuenow={Math.round(getTime())}
        tabIndex={-1}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setHover(null)}
      >
        <canvas ref={canvasRef} className="wave-canvas" />
        {shownSel && <div className="wave-selection" style={{ left: pct(shownSel.start), width: pct(shownSel.end - shownSel.start) }} />}
        {sorted.map((n, i) => (
          <button
            key={n.id}
            data-note
            type="button"
            className={`wave-note${n.end !== null ? " range" : ""}${n.id === activeNoteId ? " active" : ""}${n.resolved ? " resolved" : ""}`}
            style={{ left: pct(n.start), width: n.end !== null ? pct(n.end - n.start) : undefined }}
            onClick={() => onNoteClick(n.id)}
            title={`${formatTime(n.start)}${n.text ? ` — ${n.text}` : ""}`}
            aria-label={`Note ${i + 1} at ${formatTime(n.start)}`}
          >
            <span className="wave-note-tab">{i + 1}</span>
          </button>
        ))}
        {hover !== null && (
          <div className="wave-hover" style={{ left: pct(hover) }}>
            <span>{formatTime(hover, true)}</span>
          </div>
        )}
        <div ref={playheadRef} className="wave-playhead" />
      </div>
      <div className="wave-unit" aria-hidden>LUFS</div>
      <div className="wave-ruler" aria-hidden>
        {Array.from({ length: Math.floor(duration / rulerStep(duration)) + 1 }, (_, i) => i * rulerStep(duration)).map((t) => (
          <span key={t} style={{ left: pct(t) }}>
            {formatTime(t)}
          </span>
        ))}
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

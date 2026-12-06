// Pure timeline maths: the visible window (zoom and scroll) and looping. No browser APIs, so it runs in Node tests.

/** The part of the track the timeline shows, in seconds. */
export type View = { start: number; end: number };
export type Range = { start: number; end: number };

/** Closest zoom. The analysis has 100 values a second, so much closer than this just looks blocky. */
export const MIN_SPAN = 3;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

export const fullView = (duration: number): View => ({ start: 0, end: duration });

export const isZoomed = (v: View, duration: number) => v.start > 1e-3 || v.end < duration - 1e-3;

/** Keep a view inside the track and no closer than MIN_SPAN. */
export function clampView(v: View, duration: number): View {
  if (duration <= 0) return { start: 0, end: 0 };
  const span = clamp(v.end - v.start, Math.min(MIN_SPAN, duration), duration);
  const start = clamp(v.start, 0, duration - span);
  return { start, end: start + span };
}

/**
 * Zoom by `factor` (under 1 zooms in) keeping `anchor` at the same spot on screen,
 * like zooming at the mouse pointer.
 */
export function zoomAround(v: View, factor: number, anchor: number, duration: number): View {
  const oldSpan = v.end - v.start;
  const span = clamp(oldSpan * factor, Math.min(MIN_SPAN, duration), duration);
  const k = oldSpan > 0 ? clamp((anchor - v.start) / oldSpan, 0, 1) : 0;
  const start = anchor - k * span;
  return clampView({ start, end: start + span }, duration);
}

export const panBy = (v: View, seconds: number, duration: number) =>
  clampView({ start: v.start + seconds, end: v.end + seconds }, duration);

/** Centre the view on `t`, keeping its zoom. */
export function centreOn(v: View, t: number, duration: number): View {
  const span = v.end - v.start;
  return clampView({ start: t - span / 2, end: t + span / 2 }, duration);
}

/**
 * While playing, turn the page when the playhead leaves the view, like a DAW.
 * The playhead lands a little in from the left edge.
 */
export function follow(v: View, t: number, duration: number): View {
  if (t >= v.start && t <= v.end) return v;
  const span = v.end - v.start;
  const start = t - span * 0.02;
  return clampView({ start, end: start + span }, duration);
}

/** Roughly 6 to 12 ruler labels across whatever span is showing. */
export function rulerStep(span: number) {
  for (const s of [1, 2, 5, 10, 15, 30, 60, 120, 300]) if (span / s <= 12) return s;
  return 600;
}

/**
 * Where the playhead is, given where playback started and how long it's been going.
 * With a loop, playing past its end wraps back to its start, the same way the browser's own looping does.
 */
export function playTime(offset: number, elapsed: number, duration: number, loop: Range | null) {
  let t = offset + Math.max(0, elapsed);
  if (loop && loop.end - loop.start > 0 && t >= loop.end) t = loop.start + ((t - loop.start) % (loop.end - loop.start));
  return clamp(t, 0, duration);
}

/** Where playback should start when a loop is on: outside the loop's end jumps back to its start. */
export const loopStartOffset = (offset: number, loop: Range | null) => (loop && offset >= loop.end ? loop.start : offset);

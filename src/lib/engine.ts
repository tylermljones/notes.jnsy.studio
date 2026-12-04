import { audibleStems } from "./stems";

/** How far ahead playback is scheduled, so every source can be set up before the shared start time. */
const START_DELAY = 0.05;
/** Gain ramp time constant. ~5 ms is fast enough to feel instant and slow enough not to click. */
const RAMP = 0.005;

type Lane = {
  id: string;
  buffer: AudioBuffer;
  volume: GainNode;
  audible: GainNode;
  source: AudioBufferSourceNode | null;
  muted: boolean;
  soloed: boolean;
};

const dbToGain = (db: number) => (db <= -60 ? 0 : Math.pow(10, db / 20));

declare global {
  interface Window {
    __stemNotesEngine?: { lastStartTimes: Map<string, number> };
  }
}

/**
 * Multi-stem playback on one AudioContext clock. Every stem starts on the same
 * scheduled `when`, so they stay sample-locked through play, pause and seek.
 *
 *   per stem: AudioBufferSourceNode → volume gain → audible gain (mute/solo) → master → destination
 */
export class Engine {
  readonly ctx: AudioContext;
  private master: GainNode;
  private lanes: Lane[] = [];
  private startedAt = 0; // ctx time the current run starts at
  private offset = 0; // track time at that moment
  playing = false;
  onEnded?: () => void;

  constructor() {
    this.ctx = new AudioContext({ latencyHint: "interactive" });
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    // Debug hook for the browser test. Always on in dev; in a production build only when
    // localStorage.stemNotesDebug is "1", because the smoke test runs against the real build.
    if (typeof window !== "undefined" && (process.env.NODE_ENV !== "production" || localStorage.getItem("stemNotesDebug") === "1")) {
      window.__stemNotesEngine = { lastStartTimes: new Map() };
    }
  }

  decode(data: ArrayBuffer) {
    return this.ctx.decodeAudioData(data);
  }

  load(stems: { id: string; buffer: AudioBuffer; muted?: boolean; soloed?: boolean; volumeDb?: number }[]) {
    this.stopSources();
    for (const l of this.lanes) {
      l.volume.disconnect();
      l.audible.disconnect();
    }
    this.lanes = stems.map((s) => {
      const volume = this.ctx.createGain();
      const audible = this.ctx.createGain();
      volume.gain.value = dbToGain(s.volumeDb ?? 0);
      volume.connect(audible).connect(this.master);
      return { id: s.id, buffer: s.buffer, volume, audible, source: null, muted: !!s.muted, soloed: !!s.soloed };
    });
    this.applyAudible(true);
    this.offset = 0;
    this.playing = false;
  }

  /** The longest stem sets the session length. */
  get duration() {
    return this.lanes.reduce((d, l) => Math.max(d, l.buffer.duration), 0);
  }

  get time() {
    if (!this.playing) return this.offset;
    return Math.max(0, Math.min(this.duration, this.offset + (this.ctx.currentTime - this.startedAt)));
  }

  async play() {
    if (!this.lanes.length || this.playing) return;
    if (this.offset >= this.duration - 0.01) this.offset = 0;
    await this.ctx.resume();
    if (this.playing) return; // a second play() raced past the await
    const longest = this.lanes.reduce((a, b) => (b.buffer.duration > a.buffer.duration ? b : a));
    // Build every source first, then start them all on one shared `when`.
    for (const l of this.lanes) {
      const src = this.ctx.createBufferSource();
      src.buffer = l.buffer;
      src.connect(l.volume);
      l.source = src;
    }
    longest.source!.onended = () => {
      if (!this.playing) return;
      this.stopSources();
      this.playing = false;
      this.offset = this.duration;
      this.onEnded?.();
    };
    const when = this.ctx.currentTime + START_DELAY;
    const starts = window.__stemNotesEngine?.lastStartTimes;
    starts?.clear();
    for (const l of this.lanes) {
      // A stem shorter than the offset has nothing left to play, but still gets the same clock.
      l.source!.start(when, Math.min(this.offset, l.buffer.duration));
      starts?.set(l.id, when);
    }
    this.startedAt = when;
    this.playing = true;
  }

  pause() {
    if (!this.playing) return;
    this.offset = this.time;
    this.stopSources();
    this.playing = false;
  }

  toggle() {
    return this.playing ? this.pause() : this.play();
  }

  seek(t: number) {
    const was = this.playing;
    this.pause();
    this.offset = Math.max(0, Math.min(this.duration, t));
    if (was) void this.play();
  }

  setMuted(id: string, muted: boolean) {
    this.patch(id, { muted });
  }

  setSoloed(id: string, soloed: boolean) {
    this.patch(id, { soloed });
  }

  clearSolos() {
    for (const l of this.lanes) l.soloed = false;
    this.applyAudible();
  }

  /** Set mute and solo for every stem at once (after undo-like bulk changes from the UI). */
  setStates(states: { id: string; muted: boolean; soloed: boolean }[]) {
    for (const s of states) {
      const l = this.lanes.find((x) => x.id === s.id);
      if (l) Object.assign(l, { muted: s.muted, soloed: s.soloed });
    }
    this.applyAudible();
  }

  setVolume(id: string, db: number) {
    const l = this.lanes.find((x) => x.id === id);
    l?.volume.gain.setTargetAtTime(dbToGain(db), this.ctx.currentTime, RAMP);
  }

  private patch(id: string, p: Partial<Pick<Lane, "muted" | "soloed">>) {
    const l = this.lanes.find((x) => x.id === id);
    if (!l) return;
    Object.assign(l, p);
    this.applyAudible();
  }

  private applyAudible(immediate = false) {
    const on = audibleStems(this.lanes);
    for (const l of this.lanes) {
      const v = on.has(l.id) ? 1 : 0;
      if (immediate) l.audible.gain.value = v;
      else l.audible.gain.setTargetAtTime(v, this.ctx.currentTime, RAMP);
    }
  }

  private stopSources() {
    for (const l of this.lanes) {
      const s = l.source;
      if (!s) continue;
      l.source = null;
      s.onended = null; // null first, so stopping doesn't look like the track ending
      try { s.stop(); } catch { /* not started or already stopped */ }
      s.disconnect();
    }
  }

  dispose() {
    this.stopSources();
    void this.ctx.close();
  }
}

export const formatTime = (t: number, withMs = false) => {
  if (!isFinite(t)) return "0:00";
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const base = `${m}:${String(s).padStart(2, "0")}`;
  return withMs ? `${base}.${String(Math.floor((t % 1) * 10))}` : base;
};

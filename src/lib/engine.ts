import { audibleStems } from "./stems";
import { loopStartOffset, playTime, type Range } from "./view";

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
    __stemNotesEngine?: { lastStartTimes: Map<string, number>; engine?: Engine };
    /** Same shape, for the voice sketch player's own engine. */
    __stemNotesSketchEngine?: { lastStartTimes: Map<string, number>; engine?: Engine };
  }
}

export type Listening = "mix" | "ref";

/** Which window property an engine publishes its debug hook on. */
export type EngineHook = "__stemNotesEngine" | "__stemNotesSketchEngine";

/**
 * Multi-stem playback on one AudioContext clock. Every stem starts on the same
 * scheduled `when`, so they stay sample-locked through play, pause and seek.
 *
 *   per stem:   AudioBufferSourceNode → volume gain → audible gain (mute/solo) → mix bus → master → destination
 *   reference:  AudioBufferSourceNode → match gain (loudness) → ref bus → master
 *
 * The reference starts on the same `when` and position as the stems, so A/B switching is
 * just a short crossfade between the two buses. Loops use the sources' own looping, so
 * every source wraps on the same sample.
 */
export class Engine {
  readonly ctx: AudioContext;
  private master: GainNode;
  private mixBus: GainNode;
  private refBus: GainNode;
  private refMatch: GainNode;
  private refBuffer: AudioBuffer | null = null;
  private refSource: AudioBufferSourceNode | null = null;
  private lanes: Lane[] = [];
  private loopRange: Range | null = null;
  listening: Listening = "mix";
  /** The reference's loudness-match gain, in dB. */
  refMatchDb = 0;
  private startedAt = 0; // ctx time the current run starts at
  private offset = 0; // track time at that moment
  playing = false;
  onEnded?: () => void;
  /** This engine's debug hook object (null when the hook is off), so two engines never share start times. */
  readonly hook: { lastStartTimes: Map<string, number>; engine?: Engine } | null = null;

  /** `hook` picks which window property gets the debug hook, so a second engine doesn't clobber the audit's. */
  constructor(options: { hook?: EngineHook } = {}) {
    this.ctx = new AudioContext({ latencyHint: "interactive" });
    this.master = this.ctx.createGain();
    this.master.connect(this.ctx.destination);
    this.mixBus = this.ctx.createGain();
    this.mixBus.connect(this.master);
    this.refBus = this.ctx.createGain();
    this.refBus.gain.value = 0;
    this.refMatch = this.ctx.createGain();
    this.refMatch.connect(this.refBus).connect(this.master);
    // Debug hook for the browser test. Always on in dev; in a production build only when
    // localStorage.stemNotesDebug is "1", because the smoke test runs against the real build.
    if (typeof window !== "undefined" && (process.env.NODE_ENV !== "production" || localStorage.getItem("stemNotesDebug") === "1")) {
      this.hook = { lastStartTimes: new Map(), engine: this };
      window[options.hook ?? "__stemNotesEngine"] = this.hook;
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
      volume.connect(audible).connect(this.mixBus);
      return { id: s.id, buffer: s.buffer, volume, audible, source: null, muted: !!s.muted, soloed: !!s.soloed };
    });
    this.applyAudible(true);
    this.offset = 0;
    this.playing = false;
    this.loopRange = null;
    this.setReference(null);
  }

  /** A reference track to A/B against, played `matchDb` louder (usually quieter) so loudness matches. */
  setReference(buffer: AudioBuffer | null, matchDb = 0) {
    const was = this.playing;
    if (was) this.pause();
    this.refBuffer = buffer;
    this.refMatchDb = buffer ? matchDb : 0;
    this.refMatch.gain.value = dbToGain(this.refMatchDb);
    if (!buffer) this.listen("mix");
    if (was) void this.play();
  }

  get hasReference() {
    return this.refBuffer !== null;
  }

  /** Switch what you hear between the mix and the reference, with a short fade so it doesn't click. */
  listen(which: Listening) {
    this.listening = which === "ref" && this.refBuffer ? "ref" : "mix";
    const now = this.ctx.currentTime;
    this.mixBus.gain.setTargetAtTime(this.listening === "mix" ? 1 : 0, now, RAMP);
    this.refBus.gain.setTargetAtTime(this.listening === "ref" ? 1 : 0, now, RAMP);
  }

  get loop() {
    return this.loopRange;
  }

  /** Loop a range, or null to stop looping. Outside the range, the playhead jumps to its start. */
  setLoop(range: Range | null) {
    const t = this.time;
    const was = this.playing;
    this.pause();
    this.loopRange = range && range.end - range.start > 0.05 ? { ...range } : null;
    const r = this.loopRange;
    this.offset = r && (t < r.start || t >= r.end) ? r.start : t;
    if (was) void this.play();
  }

  /** The longest stem sets the session length. */
  get duration() {
    return this.lanes.reduce((d, l) => Math.max(d, l.buffer.duration), 0);
  }

  get time() {
    if (!this.playing) return this.offset;
    return playTime(this.offset, this.ctx.currentTime - this.startedAt, this.duration, this.loopRange);
  }

  /** `at` is an exact ctx time to start on (the sketch recorder needs one), instead of "now + a short delay". */
  async play(at?: number) {
    if (!this.lanes.length || this.playing) return;
    if (this.offset >= this.duration - 0.01 && !this.loopRange) this.offset = 0;
    this.offset = loopStartOffset(this.offset, this.loopRange);
    await this.ctx.resume();
    if (this.playing) return; // a second play() raced past the await
    const longest = this.lanes.reduce((a, b) => (b.buffer.duration > a.buffer.duration ? b : a));
    // Build every source first, then start them all on one shared `when`.
    const loop = this.loopRange;
    const make = (buffer: AudioBuffer, to: AudioNode) => {
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      if (loop) {
        src.loop = true;
        src.loopStart = loop.start;
        src.loopEnd = loop.end;
      }
      src.connect(to);
      return src;
    };
    for (const l of this.lanes) l.source = make(l.buffer, l.volume);
    // The reference plays from the same position while it lasts; past its end it's silent.
    this.refSource = this.refBuffer && this.offset < this.refBuffer.duration ? make(this.refBuffer, this.refMatch) : null;
    longest.source!.onended = () => {
      if (!this.playing) return;
      this.stopSources();
      this.playing = false;
      this.offset = this.duration;
      this.onEnded?.();
    };
    const when = at ?? this.ctx.currentTime + START_DELAY;
    const starts = this.hook?.lastStartTimes;
    starts?.clear();
    for (const l of this.lanes) {
      // A stem shorter than the offset has nothing left to play, but still gets the same clock.
      l.source!.start(when, Math.min(this.offset, l.buffer.duration));
      starts?.set(l.id, when);
    }
    if (this.refSource) {
      this.refSource.start(when, this.offset);
      starts?.set("ref", when);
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
    if (this.refSource) {
      try { this.refSource.stop(); } catch { /* not started */ }
      this.refSource.disconnect();
      this.refSource = null;
    }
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

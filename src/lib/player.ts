/** Single-track player. Phase 2 swaps the one source for a set of stem sources on the same clock. */
export class Player {
  readonly ctx: AudioContext;
  private gain: GainNode;
  private buffer: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private startedAt = 0; // ctx time when playback (re)started
  private offset = 0; // track time at that moment
  playing = false;
  onEnded?: () => void;

  constructor() {
    this.ctx = new AudioContext({ latencyHint: "interactive" });
    this.gain = this.ctx.createGain();
    this.gain.connect(this.ctx.destination);
  }

  decode(data: ArrayBuffer) {
    return this.ctx.decodeAudioData(data);
  }

  load(buffer: AudioBuffer) {
    this.stopSource();
    this.buffer = buffer;
    this.offset = 0;
    this.playing = false;
  }

  get duration() {
    return this.buffer?.duration ?? 0;
  }

  get time() {
    if (!this.playing) return this.offset;
    return Math.min(this.duration, this.offset + (this.ctx.currentTime - this.startedAt));
  }

  async play() {
    if (!this.buffer || this.playing) return;
    if (this.offset >= this.duration - 0.01) this.offset = 0;
    await this.ctx.resume();
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.gain);
    src.onended = () => {
      if (this.source !== src) return;
      this.source = null;
      this.playing = false;
      this.offset = this.duration;
      this.onEnded?.();
    };
    this.startedAt = this.ctx.currentTime;
    src.start(this.startedAt, this.offset);
    this.source = src;
    this.playing = true;
  }

  pause() {
    if (!this.playing) return;
    this.offset = this.time;
    this.stopSource();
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

  private stopSource() {
    if (!this.source) return;
    const s = this.source;
    this.source = null;
    s.onended = null;
    try { s.stop(); } catch { /* already stopped */ }
    s.disconnect();
  }

  dispose() {
    this.stopSource();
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

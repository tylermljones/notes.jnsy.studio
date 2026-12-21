import { Engine } from "./engine.ts";
import { openRecorder, type Block, type Recorder } from "./sketchRecorder.ts";
import { captureWindow, clickSchedule, cutWindow, loopSeconds } from "./sketchTiming.ts";
import type { Sketch } from "./journal.ts";

export type PlayerState = "idle" | "countIn" | "recording";

export type TakeResult = {
  /** Mono samples at `sampleRate`, exactly one loop long (short takes are padded with silence). */
  samples: Float32Array;
  sampleRate: number;
  /** Length of `samples` in seconds. */
  seconds: number;
  /** False when the take was ended early (cancel(), or the mic stopped by itself). */
  complete: boolean;
  /** False when the take was stopped before the loop started (during the count-in): nothing was sung, so there is nothing to keep. */
  captured: boolean;
};

/** Pad with silence or cut, so a buffer is exactly `frames` long. */
function fit(samples: Float32Array, frames: number): Float32Array {
  if (samples.length === frames) return samples;
  const out = new Float32Array(frames);
  out.set(samples.subarray(0, frames));
  return out;
}

/**
 * Plays a voice sketch's layers as a loop and records new layers over it.
 *
 * It owns a second Engine, so the audit's engine (and what it has loaded) is never touched.
 * Everything runs on that engine's one AudioContext clock: clicks, the layers' start and the
 * microphone's frame numbers all use the same time, which is what makes the layers line up.
 */
export class SketchPlayer {
  readonly engine = new Engine({ hook: "__stemNotesSketchEngine" });
  /** "countIn" covers waiting for the loop to start, whether or not there are click sounds. */
  state: PlayerState = "idle";
  /** Called whenever `state` changes. `loopStart` is the ctx time the take's loop begins, for drawing a countdown. */
  onStateChange?: (state: PlayerState, loopStart: number) => void;
  /** ctx time the current/last take's loop started at. */
  loopStart = 0;
  /** The same moment as a frame number on the mic's clock (round(loopStart * sampleRate)). */
  loopStartFrame = 0;

  private playStart: number | null = null; // ctx time the layers' loop started, to find the next boundary
  private clicks: OscillatorNode[] = [];
  private end: ((complete: boolean) => void) | null = null;
  private busy = false; // a take is open (or opening); state alone can't say, as it only changes once the mic is open

  get ctx() {
    return this.engine.ctx;
  }

  get playing() {
    return this.engine.playing;
  }

  /**
   * Load a sketch's layers for playback. Replaces what was loaded and stops playback, so call it when
   * layers are added or removed (volume, mute and solo change live through setLayerState).
   * Layers without a buffer in the map (their audio is on another device) are skipped.
   * Each buffer is forced to exactly one loop long: padded with silence if short, cut if long.
   */
  setSketch(sketch: Sketch, layerBuffers: Map<string, Float32Array>, sampleRate: number) {
    this.stopPlayback();
    const frames = Math.round(loopSeconds(sketch) * sampleRate);
    const lanes = frames > 0 ? sketch.layers.filter((l) => layerBuffers.has(l.id)) : [];
    this.engine.load(
      lanes.map((l) => {
        const data = fit(layerBuffers.get(l.id)!, frames);
        const buffer = this.ctx.createBuffer(1, frames, sampleRate);
        buffer.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
        return { id: l.id, buffer, volumeDb: l.volumeDb, muted: l.muted, soloed: l.soloed };
      }),
    );
    if (frames > 0) this.engine.setLoop({ start: 0, end: frames / sampleRate });
  }

  /** Play the loop from its start. */
  async play() {
    if (this.busy || this.engine.playing) return;
    await this.ctx.resume();
    // Always from 0, so `playStart` stays the true start of every loop pass.
    this.engine.seek(0);
    const at = this.ctx.currentTime + 0.05;
    this.playStart = at;
    await this.engine.play(at);
  }

  /** Stop playback. If a take is in progress it is ended early instead. */
  stop() {
    if (this.busy) return this.cancel();
    this.stopPlayback();
  }

  setLayerState(id: string, s: { volumeDb?: number; muted?: boolean; soloed?: boolean }) {
    if (s.volumeDb !== undefined) this.engine.setVolume(id, s.volumeDb);
    if (s.muted !== undefined) this.engine.setMuted(id, s.muted);
    if (s.soloed !== undefined) this.engine.setSoloed(id, s.soloed);
  }

  /**
   * Record one layer over the loop. The mic is opened first (so a permission prompt can't disturb the
   * timing), then the count-in, the loop start and the end are scheduled on the ctx clock.
   *
   *  - Click on, or nothing playing: restart from the top with `countInBeats` beats first. Beats are
   *    audible only if `sketch.click`; with click off the same wait is silent (draw it from `loopStart`).
   *  - Click off and already playing: wait for the loop's next start, then record that pass.
   *
   * Rejects with MicError if the mic can't be opened. Resolves after exactly one pass, or earlier
   * (complete: false) on cancel().
   */
  async recordPass(opts: { sketch: Sketch; countInBeats: number }): Promise<TakeResult> {
    const { sketch, countInBeats } = opts;
    const seconds = loopSeconds(sketch);
    this.assertIdle();
    let rec: Recorder;
    try {
      rec = await openRecorder(this.ctx);
    } catch (e) {
      this.busy = false;
      throw e;
    }
    const ctx = this.ctx;
    const sr = ctx.sampleRate;
    const loopFrames = Math.round(seconds * sr);
    const join = !sketch.click && this.engine.playing && this.playStart !== null;
    let loopStart: number;
    try {
      if (join) {
        // The sources loop on the sample, so passes start at playStart + k * loop length.
        const len = loopFrames / sr;
        loopStart = this.playStart! + Math.ceil((ctx.currentTime + 0.1 - this.playStart!) / len) * len;
      } else {
        this.stopPlayback();
        loopStart = ctx.currentTime + 0.15 + (countInBeats * 60) / sketch.bpm;
        this.playStart = loopStart;
        this.engine.seek(0);
        await this.engine.play(loopStart);
      }
      for (const b of clickSchedule({ bpm: sketch.bpm, bars: sketch.bars, loopStart, countInBeats: join ? 0 : countInBeats, click: sketch.click })) {
        this.click(b.time, b.accent);
      }
    } catch (e) {
      this.stopPlayback();
      await rec.stop();
      this.busy = false;
      throw e;
    }
    this.loopStart = loopStart;
    this.loopStartFrame = Math.round(loopStart * sr);
    this.setState("countIn");

    const windowNow = () =>
      captureWindow({
        loopStartFrame: this.loopStartFrame,
        sampleRate: sr,
        loopFrames,
        outputLatency: ctx.outputLatency ?? ctx.baseLatency ?? 0,
        inputLatency: rec.inputLatency,
      });

    return new Promise<TakeResult>((resolve) => {
      let finished = false;
      let timer: ReturnType<typeof setInterval> | undefined;
      let complete = true;
      const finish = (ok: boolean) => {
        if (finished) return;
        finished = true;
        complete = ok;
        clearInterval(timer);
        this.end = null;
        this.stopPlayback();
        // Stopped before the loop began (count-in, or waiting to join): the window holds only silence.
        const captured = ctx.currentTime >= loopStart;
        void rec.stop().then((blocks: Block[]) => {
          this.setState("idle");
          const samples = captured ? cutWindow(blocks, windowNow()) : new Float32Array(0);
          resolve({ samples, sampleRate: sr, seconds: loopFrames / sr, complete, captured });
        });
      };
      this.end = finish;
      rec.onTrackEnded(() => finish(false));
      timer = setInterval(() => {
        const now = ctx.currentTime;
        if (this.state === "countIn" && now >= loopStart) this.setState("recording");
        // Stop the layers when the pass is over, so the next pass doesn't leak in.
        if (now >= loopStart + loopFrames / sr && this.engine.playing) this.stopPlayback();
        // Keep listening until the mic has delivered the frame the (latency-shifted) window ends on.
        if (now >= windowNow().endFrame / sr + 0.05) finish(true);
      }, 10);
    });
  }

  /** End the current take now. It resolves with what was captured so far (padded to loop length for recordPass), complete: false. */
  cancel() {
    this.end?.(false);
  }

  dispose() {
    this.cancel();
    this.engine.dispose();
  }

  /** Claim the player before any await, so a second call can't sneak in while the mic prompt is open. */
  private assertIdle() {
    if (this.busy) throw new Error("Already recording.");
    this.busy = true;
  }

  private setState(s: PlayerState) {
    if (this.state === s) return;
    this.state = s;
    if (s === "idle") this.busy = false;
    this.onStateChange?.(s, this.loopStart);
  }

  private stopPlayback() {
    this.engine.pause();
    for (const o of this.clicks.splice(0)) {
      try { o.stop(); } catch { /* not started */ }
    }
  }

  /** A short blip at ctx time `at`; higher and louder on the first beat of a bar. */
  private click(at: number, accent: boolean) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = accent ? 1600 : 1000;
    // A fast fade-out stops the blip ending on a pop.
    gain.gain.setValueAtTime(accent ? 0.5 : 0.3, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.04);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.05);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
      const i = this.clicks.indexOf(osc);
      if (i >= 0) this.clicks.splice(i, 1);
    };
    this.clicks.push(osc);
  }
}

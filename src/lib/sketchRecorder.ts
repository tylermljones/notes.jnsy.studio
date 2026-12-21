// Microphone capture for voice sketches. The AudioWorklet (public/sketch-recorder.worklet.js)
// hands back raw blocks tagged with absolute frame numbers; sketchTiming cuts the window we want.

export type Block = { frame: number; samples: Float32Array };

/** An error whose message is safe to show the person as it is. */
export class MicError extends Error {
  readonly kind: "denied" | "none" | "other";
  constructor(kind: "denied" | "none" | "other", message: string) {
    super(message);
    this.name = "MicError";
    this.kind = kind;
  }
}

export function toMicError(e: unknown): MicError {
  if (e instanceof MicError) return e;
  const name = (e as { name?: string } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return new MicError("denied", "Allow the microphone for this site to record.");
  if (name === "NotFoundError" || name === "OverconstrainedError" || name === "DevicesNotFoundError")
    return new MicError("none", "No microphone found. Plug one in and try again.");
  return new MicError("other", "Couldn't start the microphone. Try again.");
}

export type Recorder = {
  /** Everything captured so far (a live view: more arrives while recording). */
  blocks(): Block[];
  /** Seconds the mic adds before audio reaches us, if the browser says; else 0. */
  inputLatency: number;
  /** Runs when the mic stops by itself (permission revoked, device unplugged, a call took it). */
  onTrackEnded(cb: () => void): void;
  /** Flushes the worklet, then turns the mic off. Safe to call twice (the second call returns the same result). */
  stop(): Promise<Block[]>;
};

/** Open the mic and start capturing on `ctx`. Asks permission first, so the prompt happens before any timing. */
export async function openRecorder(ctx: AudioContext): Promise<Recorder> {
  let stream: MediaStream | null = null;
  const closers: (() => void)[] = [];
  const releaseAll = () => {
    for (const c of closers.splice(0)) {
      try { c(); } catch { /* already closed */ }
    }
    stream?.getTracks().forEach((t) => t.stop());
  };
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new MicError("none", "This browser can't record from a microphone.");
    // Echo cancellation, noise suppression and gain control all shape the sound and add delay we can't measure.
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 },
    });
    await ctx.resume();
    await ctx.audioWorklet.addModule("/sketch-recorder.worklet.js");

    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, "sketch-recorder", { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    // Some browsers only run a node that reaches the speakers, so route it through a gain of 0:
    // the worklet runs, and the mic is never heard.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(node);
    node.connect(mute).connect(ctx.destination);
    closers.push(() => source.disconnect(), () => node.disconnect(), () => mute.disconnect());

    const blocks: Block[] = [];
    let flushed: (() => void) | null = null;
    node.port.onmessage = (e: MessageEvent) => {
      if (e.data?.done) flushed?.();
      else if (e.data?.samples) blocks.push({ frame: e.data.frame, samples: e.data.samples });
    };

    const track = stream.getAudioTracks()[0];
    const latency = (track?.getSettings() as { latency?: number } | undefined)?.latency;
    const inputLatency = typeof latency === "number" && isFinite(latency) ? latency : 0;

    const endedCallbacks: (() => void)[] = [];
    for (const t of stream.getAudioTracks()) t.addEventListener("ended", () => endedCallbacks.forEach((cb) => cb()));

    let stopping: Promise<Block[]> | null = null;
    const stop = () =>
      (stopping ??= (async () => {
        // Ask the worklet to flush; don't wait forever if it's gone.
        await new Promise<void>((resolve) => {
          flushed = resolve;
          setTimeout(resolve, 500);
          try { node.port.postMessage({ type: "stop" }); } catch { resolve(); }
        });
        node.port.onmessage = null;
        releaseAll();
        return blocks;
      })());

    return {
      blocks: () => blocks,
      inputLatency,
      onTrackEnded: (cb) => void endedCallbacks.push(cb),
      stop,
    };
  } catch (e) {
    // The mic must never stay on after a failure.
    releaseAll();
    throw toMicError(e);
  }
}

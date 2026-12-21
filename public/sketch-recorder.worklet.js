// Hand-written (no build step) so the service worker can cache it as-is.
// Copies the mic's samples out of the audio thread in batches, each tagged with the absolute
// frame number of its first sample, so the page can cut the exact window it needs.

const BATCH = 2048; // about 46 ms at 44.1 kHz: few messages, still low delay when stopping

class SketchRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(BATCH);
    this.fill = 0;
    this.batchFrame = 0;
    this.stopped = false;
    this.port.onmessage = (e) => {
      if (e.data && e.data.type === "stop") {
        this.flush();
        this.stopped = true;
        this.port.postMessage({ done: true });
      }
    };
  }

  flush() {
    if (this.fill === 0) return;
    // slice() copies, so the batch is ours once the buffer is reused.
    this.port.postMessage({ frame: this.batchFrame, samples: this.buf.slice(0, this.fill) });
    this.fill = 0;
  }

  process(inputs, outputs) {
    if (this.stopped) return false;
    const out = outputs[0] && outputs[0][0];
    const input = inputs[0] && inputs[0][0];
    // No input channel (mic gone) still has to advance the frame count, so write silence.
    const n = input ? input.length : out ? out.length : 128;
    let from = 0;
    // If the browser skipped blocks (a stall), a batch must not span the gap: its frame number
    // would be wrong for everything after it. Start a new batch instead.
    if (this.fill > 0 && this.batchFrame + this.fill !== currentFrame) this.flush();
    while (from < n) {
      if (this.fill === 0) this.batchFrame = currentFrame + from;
      const take = Math.min(n - from, BATCH - this.fill);
      if (input) this.buf.set(input.subarray(from, from + take), this.fill);
      else this.buf.fill(0, this.fill, this.fill + take);
      this.fill += take;
      from += take;
      if (this.fill === BATCH) this.flush();
    }
    // The mic must never be audible: output stays silent (Float32Array starts zeroed).
    return true;
  }
}

registerProcessor("sketch-recorder", SketchRecorder);

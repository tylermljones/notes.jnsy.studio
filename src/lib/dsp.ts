// Pure DSP for Stem Notes. No browser APIs, so it runs in a Web Worker and in Node tests.
//
// Loudness follows ITU-R BS.1770-4 / EBU R128:
//   K-weighting (pre-filter shelf + RLB high-pass), mean square per channel,
//   momentary = 400 ms window, short-term = 3 s window,
//   integrated = 400 ms blocks (75% overlap), absolute gate -70 LUFS, relative gate -10 LU.

export type Coeffs = { b0: number; b1: number; b2: number; a1: number; a2: number };

/** Biquad, transposed direct form II. Returns a new array. */
export function biquad(x: Float32Array, c: Coeffs): Float32Array {
  const y = new Float32Array(x.length);
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < x.length; i++) {
    const xi = x[i];
    const yi = c.b0 * xi + z1;
    z1 = c.b1 * xi - c.a1 * yi + z2;
    z2 = c.b2 * xi - c.a2 * yi;
    y[i] = yi;
  }
  return y;
}

/** BS.1770 K-weighting coefficients for any sample rate (same derivation as libebur128). */
export function kWeighting(fs: number): [Coeffs, Coeffs] {
  // Stage 1: high shelf (head effects)
  let f0 = 1681.974450955533;
  const G = 3.999843853973347;
  let Q = 0.7071752369554196;
  let K = Math.tan((Math.PI * f0) / fs);
  const Vh = Math.pow(10, G / 20);
  const Vb = Math.pow(Vh, 0.4996667741545416);
  let a0 = 1 + K / Q + K * K;
  const shelf: Coeffs = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  // Stage 2: RLB high-pass
  f0 = 38.13547087602444;
  Q = 0.5003270373238773;
  K = Math.tan((Math.PI * f0) / fs);
  a0 = 1 + K / Q + K * K;
  const hp: Coeffs = {
    b0: 1,
    b1: -2,
    b2: 1,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  return [shelf, hp];
}

/** RBJ cookbook low/high-pass. */
export function rbj(type: "lowpass" | "highpass", f: number, fs: number, q = Math.SQRT1_2): Coeffs {
  const w0 = (2 * Math.PI * f) / fs;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const a0 = 1 + alpha;
  if (type === "lowpass") {
    return { b0: (1 - cos) / 2 / a0, b1: (1 - cos) / a0, b2: (1 - cos) / 2 / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
  }
  return { b0: (1 + cos) / 2 / a0, b1: -(1 + cos) / a0, b2: (1 + cos) / 2 / a0, a1: (-2 * cos) / a0, a2: (1 - alpha) / a0 };
}

/** Two cascaded 2nd-order sections = 4th-order (24 dB/oct) Linkwitz-Riley-ish split. */
function filter4(x: Float32Array, type: "lowpass" | "highpass", f: number, fs: number) {
  const c = rbj(type, f, fs);
  return biquad(biquad(x, c), c);
}

export const LOW_SPLIT_HZ = 200;
export const HIGH_SPLIT_HZ = 2500;
export const SLICE_SECONDS = 0.01; // 10 ms display resolution
export const LUFS_FLOOR = -70;

export type Analysis = {
  version: 1;
  sampleRate: number;
  duration: number;
  channels: number;
  sliceSeconds: number;
  /** Per slice: K-weighted loudness of that slice, in LUFS-style units. */
  loud: Float32Array;
  /** Per slice: RMS of the mono signal in each band. */
  lo: Float32Array;
  mid: Float32Array;
  hi: Float32Array;
  /** Short-term loudness (3 s window) every 100 ms. */
  shortTerm: Float32Array;
  integrated: number;
  maxMomentary: number;
  maxShortTerm: number;
  samplePeakDb: number;
};

/**
 * How many dB to turn a reference track up (usually down) so it plays as loud as the mix.
 * Boosts are capped, since turning a quiet reference up a lot would clip.
 */
export function matchGainDb(mixLufs: number, refLufs: number, maxBoost = 6) {
  if (!isFinite(mixLufs) || !isFinite(refLufs)) return 0;
  return Math.max(-40, Math.min(maxBoost, mixLufs - refLufs));
}

export const toLufs = (power: number) => (power > 0 ? -0.691 + 10 * Math.log10(power) : -Infinity);

/**
 * Analyse one track. `channels` holds raw PCM per channel (1 or 2 are used;
 * extra channels are ignored rather than surround-weighted).
 */
export function analyze(
  channelsIn: Float32Array[],
  fs: number,
  onProgress?: (fraction: number) => void,
): Analysis {
  const channels = channelsIn.slice(0, 2);
  const n = channels[0].length;
  const report = (f: number) => onProgress?.(f);

  // --- Sample peak
  let peak = 0;
  for (const ch of channels) for (let i = 0; i < n; i++) { const a = Math.abs(ch[i]); if (a > peak) peak = a; }
  report(0.05);

  // --- K-weighted squares summed across channels (channel weight G = 1 for L/R)
  const [shelf, hp] = kWeighting(fs);
  const kwSq = new Float64Array(n);
  channels.forEach((ch, ci) => {
    const kw = biquad(biquad(ch, shelf), hp);
    for (let i = 0; i < n; i++) kwSq[i] += kw[i] * kw[i];
    report(0.1 + 0.3 * ((ci + 1) / channels.length));
  });

  // --- Mono sum for band analysis
  const mono = new Float32Array(n);
  for (const ch of channels) for (let i = 0; i < n; i++) mono[i] += ch[i] / channels.length;
  const lowBand = filter4(mono, "lowpass", LOW_SPLIT_HZ, fs);
  report(0.5);
  const highBand = filter4(mono, "highpass", HIGH_SPLIT_HZ, fs);
  report(0.6);
  const midBand = filter4(filter4(mono, "highpass", LOW_SPLIT_HZ, fs), "lowpass", HIGH_SPLIT_HZ, fs);
  report(0.75);

  // --- Display slices
  const sliceLen = Math.max(1, Math.round(fs * SLICE_SECONDS));
  const slices = Math.ceil(n / sliceLen);
  const loud = new Float32Array(slices);
  const lo = new Float32Array(slices);
  const mid = new Float32Array(slices);
  const hi = new Float32Array(slices);
  for (let s = 0; s < slices; s++) {
    const a = s * sliceLen;
    const b = Math.min(n, a + sliceLen);
    let p = 0, l = 0, m = 0, h = 0;
    for (let i = a; i < b; i++) {
      p += kwSq[i];
      l += lowBand[i] * lowBand[i];
      m += midBand[i] * midBand[i];
      h += highBand[i] * highBand[i];
    }
    const len = b - a;
    loud[s] = Math.max(LUFS_FLOOR, toLufs(p / len));
    lo[s] = Math.sqrt(l / len);
    mid[s] = Math.sqrt(m / len);
    hi[s] = Math.sqrt(h / len);
  }
  report(0.85);

  // --- 100 ms hops -> momentary (4 hops), short-term (30 hops), integrated gating
  const hopLen = Math.round(fs * 0.1);
  const hops = Math.floor(n / hopLen);
  const hopPow = new Float64Array(hops);
  for (let k = 0; k < hops; k++) {
    let p = 0;
    for (let i = k * hopLen; i < (k + 1) * hopLen; i++) p += kwSq[i];
    hopPow[k] = p / hopLen;
  }
  const windowed = (w: number) => {
    const out: number[] = [];
    for (let k = 0; k + w <= hops; k++) {
      let p = 0;
      for (let j = 0; j < w; j++) p += hopPow[k + j];
      out.push(p / w);
    }
    return out;
  };
  const momentaryPow = windowed(4);
  const shortPow = windowed(30);

  const absGated = momentaryPow.filter((p) => toLufs(p) > -70);
  let integrated = -Infinity;
  if (absGated.length) {
    const relThreshold = toLufs(absGated.reduce((a, b) => a + b, 0) / absGated.length) - 10;
    const relGated = absGated.filter((p) => toLufs(p) > relThreshold);
    if (relGated.length) integrated = toLufs(relGated.reduce((a, b) => a + b, 0) / relGated.length);
  }
  const maxOf = (arr: number[]) => arr.reduce((m, p) => Math.max(m, toLufs(p)), -Infinity);
  report(1);

  return {
    version: 1,
    sampleRate: fs,
    duration: n / fs,
    channels: channels.length,
    sliceSeconds: sliceLen / fs,
    loud,
    lo,
    mid,
    hi,
    shortTerm: Float32Array.from(shortPow.map(toLufs)),
    integrated,
    maxMomentary: maxOf(momentaryPow),
    maxShortTerm: maxOf(shortPow),
    samplePeakDb: peak > 0 ? 20 * Math.log10(peak) : -Infinity,
  };
}

/** Per-track reference level for each band (90th percentile), so colour adapts to the mix. */
export function bandReferences(a: Pick<Analysis, "lo" | "mid" | "hi">) {
  const p90 = (arr: Float32Array) => {
    const s = Float32Array.from(arr).sort();
    return s[Math.floor(s.length * 0.9)] || 1e-9;
  };
  return { lo: p90(a.lo), mid: p90(a.mid), hi: p90(a.hi) };
}

/** Map band energies to an RGB colour: lows red, mids green, highs blue, strongest band saturated. */
export function bandColour(l: number, m: number, h: number, ref: { lo: number; mid: number; hi: number }): [number, number, number] {
  const r = l / ref.lo;
  const g = m / ref.mid;
  const b = h / ref.hi;
  const max = Math.max(r, g, b) || 1;
  // Slight curve so mixed content reads as a blend instead of a muddy grey.
  const c = (v: number) => Math.round(34 + 196 * Math.pow(v / max, 1.25));
  return [c(r), c(g), c(b)];
}

/**
 * Add one stem into a running stereo sum, growing it if this stem is longer.
 * Mono stems feed both sides (same as a centred mono source on a mixer).
 * Works in place so a worker can sum stems as they arrive without holding them all.
 */
export function mixInto(sum: [Float32Array, Float32Array] | null, stem: Float32Array[]): [Float32Array, Float32Array] {
  const a = stem[0];
  const b = stem[1] ?? stem[0];
  let [l, r] = sum ?? [new Float32Array(0), new Float32Array(0)];
  if (a.length > l.length) {
    const nl = new Float32Array(a.length);
    const nr = new Float32Array(a.length);
    nl.set(l);
    nr.set(r);
    l = nl;
    r = nr;
  }
  for (let i = 0; i < a.length; i++) { l[i] += a[i]; r[i] += b[i]; }
  return [l, r];
}

/** Sum stems sample by sample into one stereo pair. Shorter stems just stop contributing. */
export function sumStems(stems: Float32Array[][]): [Float32Array, Float32Array] {
  let sum: [Float32Array, Float32Array] | null = null;
  for (const s of stems) if (s.length) sum = mixInto(sum, s);
  return sum ?? [new Float32Array(0), new Float32Array(0)];
}

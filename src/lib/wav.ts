// Mono 16-bit PCM WAV: the only format sketch layers are stored in.

const clamp = (x: number) => (x > 1 ? 1 : x < -1 ? -1 : x);

export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
  const dataBytes = samples.length * 2;
  const buf = new ArrayBuffer(44 + dataBytes);
  const v = new DataView(buf);
  const tag = (o: number, s: string) => {
    for (let i = 0; i < 4; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  tag(0, "RIFF");
  v.setUint32(4, 36 + dataBytes, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true); // byte rate
  v.setUint16(32, 2, true); // block align
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    // Scale by 32768 and cap at 32767 so +1.0 does not wrap to a negative.
    const s = Math.round(clamp(samples[i]) * 32768);
    v.setInt16(44 + i * 2, s > 32767 ? 32767 : s, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

export function decodeWavMono(buf: ArrayBuffer): { samples: Float32Array; sampleRate: number } {
  const v = new DataView(buf);
  const tag = (o: number) =>
    String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (buf.byteLength < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("Not a WAV file");
  let sampleRate = 0;
  let haveFmt = false;
  // Walk the chunks so extra ones (LIST etc.) before `data` are tolerated.
  let pos = 12;
  while (pos + 8 <= buf.byteLength) {
    const id = tag(pos);
    const size = v.getUint32(pos + 4, true);
    const body = pos + 8;
    if (id === "fmt ") {
      if (body + 16 > buf.byteLength) throw new Error("WAV fmt chunk is cut short");
      if (v.getUint16(body, true) !== 1) throw new Error("WAV is not PCM");
      if (v.getUint16(body + 2, true) !== 1) throw new Error("WAV is not mono");
      if (v.getUint16(body + 14, true) !== 16) throw new Error("WAV is not 16-bit");
      sampleRate = v.getUint32(body + 4, true);
      haveFmt = true;
    } else if (id === "data") {
      if (!haveFmt) throw new Error("WAV has no fmt chunk before data");
      const n = Math.floor(Math.min(size, buf.byteLength - body) / 2);
      const samples = new Float32Array(n);
      for (let i = 0; i < n; i++) samples[i] = v.getInt16(body + i * 2, true) / 32768;
      return { samples, sampleRate };
    }
    pos = body + size + (size % 2); // chunks are padded to even length
  }
  throw new Error("WAV has no data chunk");
}

export function mixLayers(layers: { samples: Float32Array; gain: number }[]): Float32Array {
  let length = 0;
  for (const l of layers) length = Math.max(length, l.samples.length);
  const out = new Float32Array(length);
  for (const l of layers) for (let i = 0; i < l.samples.length; i++) out[i] += l.samples[i] * l.gain;
  for (let i = 0; i < length; i++) out[i] = clamp(out[i]);
  return out;
}

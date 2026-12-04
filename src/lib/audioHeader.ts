// Read channel count and length from a WAV or AIFF header without decoding the file.
// Pure (works on the first few KB of the file), so it's tested in Node.

export type HeaderInfo = { channels: number; duration: number };

const tag = (v: DataView, o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

/** IEEE 754 80-bit extended float, big-endian (AIFF sample rate). */
function readExtended(v: DataView, o: number) {
  const expon = v.getUint16(o) & 0x7fff;
  const hi = v.getUint32(o + 2);
  const lo = v.getUint32(o + 6);
  if (expon === 0 && hi === 0 && lo === 0) return 0;
  const sign = v.getUint16(o) & 0x8000 ? -1 : 1;
  return sign * (hi * Math.pow(2, expon - 16383 - 31) + lo * Math.pow(2, expon - 16383 - 63));
}

function readWav(v: DataView): HeaderInfo | null {
  let o = 12;
  let channels = 0, sampleRate = 0, blockAlign = 0;
  while (o + 8 <= v.byteLength) {
    const id = tag(v, o);
    const size = v.getUint32(o + 4, true);
    if (id === "fmt " && o + 20 <= v.byteLength) {
      channels = v.getUint16(o + 10, true);
      sampleRate = v.getUint32(o + 12, true);
      blockAlign = v.getUint16(o + 20, true);
    } else if (id === "data") {
      return channels && sampleRate && blockAlign ? { channels, duration: size / blockAlign / sampleRate } : null;
    }
    o += 8 + size + (size % 2);
  }
  return null;
}

function readAiff(v: DataView): HeaderInfo | null {
  let o = 12;
  while (o + 8 <= v.byteLength) {
    const id = tag(v, o);
    const size = v.getUint32(o + 4);
    if (id === "COMM" && o + 26 <= v.byteLength) {
      const channels = v.getInt16(o + 8);
      const frames = v.getUint32(o + 10);
      const sampleRate = readExtended(v, o + 16);
      return channels > 0 && sampleRate > 0 ? { channels, duration: frames / sampleRate } : null;
    }
    o += 8 + size + (size % 2);
  }
  return null;
}

/** Null for other formats or a header we can't read; the caller then estimates after decoding. */
export function readAudioHeader(bytes: ArrayBuffer): HeaderInfo | null {
  if (bytes.byteLength < 12) return null;
  const v = new DataView(bytes);
  const riff = tag(v, 0);
  const form = tag(v, 8);
  try {
    if (riff === "RIFF" && form === "WAVE") return readWav(v);
    if (riff === "FORM" && (form === "AIFF" || form === "AIFC")) return readAiff(v);
  } catch {
    /* truncated header */
  }
  return null;
}

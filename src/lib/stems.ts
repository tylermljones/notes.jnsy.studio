// Pure stem helpers: naming, kind guessing, ordering, mute/solo rules and mono detection.
// No browser APIs, so it runs in Node tests.

export type StemKind = "drums" | "bass" | "keys" | "synth" | "guitar" | "vox" | "fx" | "other";

export const STEM_KINDS: StemKind[] = ["drums", "bass", "keys", "synth", "guitar", "vox", "fx", "other"];

/** Name-chip accents. Muted earth tones so they never compete with the RGB waveform. */
export const KIND_COLOURS: Record<StemKind, string> = {
  drums: "#a0624a",
  bass: "#8a6f45",
  keys: "#7d8a5a",
  synth: "#5f7f78",
  guitar: "#9a7f4f",
  vox: "#a87b6e",
  fx: "#7a6f86",
  other: "#7c766c",
};

export const AUDIO_EXTENSIONS = ["wav", "aif", "aiff", "flac", "mp3", "m4a", "ogg", "opus"];
/** For a file input's `accept`: browsers match by type or by extension, so list both. */
export const AUDIO_ACCEPT = `audio/*,${AUDIO_EXTENSIONS.map((e) => `.${e}`).join(",")}`;
/** The formats in words, for hints and error messages. Keep in step with AUDIO_EXTENSIONS. */
export const AUDIO_FORMATS_LABEL = "WAV, AIFF, FLAC, MP3, M4A, OGG or Opus";
export const NOT_AUDIO_MESSAGE = `That isn't an audio file. Use ${AUDIO_FORMATS_LABEL}.`;
export const MAX_STEMS = 16;

/** Audio by extension, skipping dotfiles such as macOS `._foo.wav` resource forks. */
export function isAudioFileName(fileName: string) {
  const base = fileName.split(/[\\/]/).pop() ?? fileName;
  if (base.startsWith(".")) return false;
  const ext = base.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  return !!ext && AUDIO_EXTENSIONS.includes(ext);
}

const stripExtension = (s: string) => s.replace(/\.[a-z0-9]{1,5}$/i, "");

// Only 1–2 digits count as a track number, so names like "808 bass" keep their 808.
const TRACK_NUMBER = /^(\d{1,2})(?:\s*[-_.)]\s*|\s+)(?=\S)/;

/** The leading track number of a file name, or null if it has none. */
export function trackNumber(fileName: string): number | null {
  const m = stripExtension(fileName).match(TRACK_NUMBER);
  return m ? Number(m[1]) : null;
}

const BOUNCE_SUFFIX = /(?:\s*\(stem\)|[\s_-]+(?:bounce|print|st|mono))$/i;

export function cleanStemName(fileName: string): string {
  let s = stripExtension(fileName.trim());
  s = s.replace(TRACK_NUMBER, "");
  // Suffixes can stack ("_mono_bounce"); stop before the name would vanish.
  for (let prev = ""; prev !== s; ) {
    prev = s;
    const next = s.replace(BOUNCE_SUFFIX, "");
    if (next.trim()) s = next;
  }
  s = s.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  return s || stripExtension(fileName).toLowerCase() || "stem";
}

const KIND_KEYWORDS: [StemKind, string[]][] = [
  ["drums", ["kick", "snare", "hat", "hh", "tom", "perc", "drum", "cymbal", "ride", "crash", "clap", "oh", "overhead", "room"]],
  ["bass", ["bass", "sub", "808"]],
  // Checked before synth so "lead vox" is vox while "lead" alone is synth.
  ["vox", ["vox", "vocal", "voc", "lead vox", "bv", "bgv", "adlib", "choir"]],
  ["guitar", ["gtr", "guitar"]],
  ["keys", ["keys", "piano", "rhodes", "organ", "wurli"]],
  ["synth", ["synth", "pad", "lead", "arp", "pluck"]],
  ["fx", ["fx", "sfx", "riser", "impact", "sweep", "reverb", "verb", "delay"]],
];

export function guessKind(name: string): StemKind {
  // Whole words only (so "bassoon" isn't bass), with letter/digit runs split ("kick2" → "kick 2").
  // A plain plural also counts, so "hats" and "vocals" match "hat" and "vocal".
  const words = name
    .toLowerCase()
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/(\d)([a-z])/g, "$1 $2")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const padded = ` ${words.join(" ")} `;
  for (const [kind, keys] of KIND_KEYWORDS) if (keys.some((k) => padded.includes(` ${k} `) || padded.includes(` ${k}s `))) return kind;
  return "other";
}

/**
 * Lane order. If every file has a track number, follow it (the producer already chose an order);
 * otherwise group by kind, then by name.
 */
export function orderStems<T extends { fileName: string; name: string; kind: StemKind }>(stems: T[]): T[] {
  const numbers = stems.map((s) => trackNumber(s.fileName));
  if (stems.length > 0 && numbers.every((n) => n !== null)) {
    return stems
      .map((s, i) => ({ s, n: numbers[i] as number }))
      .sort((a, b) => a.n - b.n || a.s.name.localeCompare(b.s.name))
      .map((x) => x.s);
  }
  return [...stems].sort(
    (a, b) => STEM_KINDS.indexOf(a.kind) - STEM_KINDS.indexOf(b.kind) || a.name.localeCompare(b.name),
  );
}

/** DAW rules: any solo means only soloed, unmuted stems play; otherwise every unmuted stem plays. */
export function audibleStems(stems: { id: string; muted: boolean; soloed: boolean }[]): Set<string> {
  const anySolo = stems.some((s) => s.soloed);
  return new Set(stems.filter((s) => !s.muted && (!anySolo || s.soloed)).map((s) => s.id));
}

/** True when a "stereo" file is really mono: L and R match sample for sample. */
export function isEffectivelyMono(l: Float32Array, r: Float32Array, tolerance = 1e-5) {
  if (l.length !== r.length) return false;
  for (let i = 0; i < l.length; i++) if (Math.abs(l[i] - r[i]) >= tolerance) return false;
  return true;
}

/** Stems more than `toleranceSeconds` shorter than the longest one. */
export function shortStems<T extends { duration: number }>(stems: T[], toleranceSeconds = 0.05): T[] {
  const longest = Math.max(0, ...stems.map((s) => s.duration));
  return stems.filter((s) => longest - s.duration > toleranceSeconds);
}

/** Bytes needed to hold decoded Float32 PCM. */
export const pcmBytes = (duration: number, sampleRate: number, channels: number) => duration * sampleRate * channels * 4;

export const MEMORY_WARNING_BYTES = 1.5 * 1024 ** 3;

/** Clamp a volume to the fader range. */
export const clampVolumeDb = (db: number) => Math.max(-60, Math.min(6, Math.round(db * 10) / 10));

import { readAudioHeader } from "./audioHeader";
import { AnalysisPool, CancelledError } from "./analyzeFile";
import { REFERENCE_KEY, type Project, type Reference, type Stem } from "./db";
import type { Analysis } from "./dsp";
import type { Engine } from "./engine";
import {
  cleanStemName,
  guessKind,
  isEffectivelyMono,
  MEMORY_WARNING_BYTES,
  orderStems,
  pcmBytes,
  shortStems,
} from "./stems";

export type StemStatus = "waiting" | "decoding" | "analysing" | "done";
export type StemProgress = { name: string; status: StemStatus; fraction: number };
export type ImportProgress = {
  stems: StemProgress[];
  /** Mix analysis progress, 0..1. Null when opening (nothing to analyse). */
  mix: number | null;
  overall: number;
  memoryWarning: string | null;
};

export type ImportResult = {
  project: Project;
  buffers: Map<string, AudioBuffer>;
  audio: Map<string, Blob>;
  /** Names of stems noticeably shorter than the longest. */
  shortStems: string[];
  memoryWarning: string | null;
};

const HEADER_BYTES = 64 * 1024;

const memoryMessage = (bytes: number) =>
  `This session needs about ${(bytes / 1024 ** 3).toFixed(1)} GB of memory and may be slow.`;

function overall(stems: StemProgress[], mix: number | null) {
  const stemPart = stems.reduce((s, p) => s + (p.status === "done" ? 1 : p.status === "analysing" ? 0.1 + 0.9 * p.fraction : p.status === "decoding" ? 0.05 : 0), 0);
  return mix === null ? stemPart / Math.max(1, stems.length) : (stemPart + mix) / (stems.length + 1);
}

/** Keep only one channel when a stereo file is really mono: same sound, half the memory. */
function maybeMono(ctx: BaseAudioContext, buffer: AudioBuffer, force = false): AudioBuffer {
  if (buffer.numberOfChannels < 2) return buffer;
  const l = buffer.getChannelData(0);
  if (!force && !isEffectivelyMono(l, buffer.getChannelData(1))) return buffer;
  const mono = ctx.createBuffer(1, buffer.length, buffer.sampleRate);
  mono.copyToChannel(l, 0);
  return mono;
}

const throwIfAborted = (signal: AbortSignal) => {
  if (signal.aborted) throw new CancelledError();
};

/**
 * Decode, check and analyse a set of stem files. Saves nothing: the caller saves on success,
 * so a cancel leaves no trace.
 */
export async function importStems(
  files: File[],
  opts: { projectName: string; engine: Engine; signal: AbortSignal; onProgress: (p: ImportProgress) => void },
): Promise<ImportResult> {
  const { engine, signal } = opts;
  const ctx = engine.ctx;
  const metas = orderStems(
    files.map((file) => {
      const name = cleanStemName(file.name);
      return { file, fileName: file.name, name, kind: guessKind(name), id: crypto.randomUUID() };
    }),
  );

  const progress: ImportProgress = {
    stems: metas.map((m) => ({ name: m.name, status: "waiting", fraction: 0 })),
    mix: 0,
    overall: 0,
    memoryWarning: null,
  };
  const emit = () => {
    progress.overall = overall(progress.stems, progress.mix);
    opts.onProgress({ ...progress, stems: progress.stems.map((s) => ({ ...s })) });
  };
  const setStem = (i: number, p: Partial<StemProgress>) => {
    Object.assign(progress.stems[i], p);
    emit();
  };
  emit();

  // Memory estimate before decoding, from WAV/AIFF headers (decoded audio is resampled to the context rate).
  const headerBytes = await Promise.all(
    metas.map(async (m) => {
      const h = readAudioHeader(await m.file.slice(0, HEADER_BYTES).arrayBuffer());
      return h ? pcmBytes(h.duration, ctx.sampleRate, Math.min(2, h.channels)) : 0;
    }),
  );
  const checkMemory = (bytes: number) => {
    if (!progress.memoryWarning && bytes > MEMORY_WARNING_BYTES) {
      progress.memoryWarning = memoryMessage(bytes);
      emit();
    }
  };
  checkMemory(headerBytes.reduce((a, b) => a + b, 0));

  const pool = new AnalysisPool();
  const onAbort = () => pool.terminate();
  signal.addEventListener("abort", onAbort);
  const mixId = crypto.randomUUID();
  const buffers = new Map<string, AudioBuffer>();
  const analyses: Promise<Analysis>[] = [];
  const mixAdds: Promise<void>[] = [];
  let decodedBytes = 0;

  try {
    for (let i = 0; i < metas.length; i++) {
      // Decode the next stem while earlier ones are analysed, but don't run far ahead:
      // queued jobs hold a copy of their PCM.
      while (pool.waiting > 0) {
        throwIfAborted(signal);
        await new Promise((r) => setTimeout(r, 30));
      }
      throwIfAborted(signal);
      const m = metas[i];
      setStem(i, { status: "decoding" });
      // One at a time: decoding in parallel spikes memory.
      const decoded = await engine.decode(await m.file.arrayBuffer());
      throwIfAborted(signal);
      const buffer = maybeMono(ctx, decoded);
      buffers.set(m.id, buffer);

      decodedBytes += pcmBytes(buffer.duration, buffer.sampleRate, buffer.numberOfChannels);
      checkMemory(decodedBytes + headerBytes.slice(i + 1).reduce((a, b) => a + b, 0));

      setStem(i, { status: "analysing", fraction: 0 });
      const copies = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, c) => buffer.getChannelData(c).slice());
      const analysed = pool.analyze(copies, buffer.sampleRate, (f) => setStem(i, { fraction: f })).then(({ result, channels }) => {
        setStem(i, { status: "done", fraction: 1 });
        // The worker handed the PCM back; pass it straight on to the mix sum.
        const added = pool.mixAdd(mixId, channels);
        added.catch(() => {}); // awaited below; this only stops an "unhandled" warning if we cancel first
        mixAdds.push(added);
        return result;
      });
      analysed.catch(() => {}); // same: a cancel can reject this before Promise.all below is reached
      analyses.push(analysed);
    }

    const stemAnalyses = await Promise.all(analyses);
    await Promise.all(mixAdds);
    throwIfAborted(signal);
    const mix = await pool.mixFinish(mixId, ctx.sampleRate, (f) => {
      progress.mix = f;
      emit();
    });
    throwIfAborted(signal);

    const stems: Stem[] = metas.map((m, i) => ({
      id: m.id,
      name: m.name,
      fileName: m.fileName,
      kind: m.kind,
      order: i,
      channels: buffers.get(m.id)!.numberOfChannels === 1 ? 1 : 2,
      analysis: stemAnalyses[i],
      muted: false,
      soloed: false,
      volumeDb: 0,
    }));
    const now = Date.now();
    return {
      project: { id: crypto.randomUUID(), name: opts.projectName, createdAt: now, updatedAt: now, stems, mix, notes: [] },
      buffers,
      audio: new Map(metas.map((m) => [m.id, m.file])),
      memoryWarning: progress.memoryWarning,
      shortStems: shortStems(stems.map((s) => ({ name: s.name, duration: buffers.get(s.id)!.duration }))).map((s) => s.name),
    };
  } finally {
    signal.removeEventListener("abort", onAbort);
    pool.terminate();
  }
}

/** Decode a saved project's stems, one at a time. Analysis comes from the project, never recomputed. */
export async function openStems(
  project: Project,
  audio: Map<string, Blob>,
  opts: { engine: Engine; signal: AbortSignal; onProgress: (p: ImportProgress) => void },
): Promise<Map<string, AudioBuffer>> {
  const stems = [...project.stems].sort((a, b) => a.order - b.order);
  const progress: StemProgress[] = stems.map((s) => ({ name: s.name, status: "waiting", fraction: 0 }));
  const emit = () => opts.onProgress({ stems: progress.map((p) => ({ ...p })), mix: null, overall: overall(progress, null), memoryWarning: null });
  const buffers = new Map<string, AudioBuffer>();
  for (let i = 0; i < stems.length; i++) {
    throwIfAborted(opts.signal);
    progress[i].status = "decoding";
    emit();
    const blob = audio.get(stems[i].id)!;
    const decoded = await opts.engine.decode(await blob.arrayBuffer());
    // Stems detected as mono at import were saved as the original file; keep them mono here too.
    buffers.set(stems[i].id, stems[i].channels === 1 ? maybeMono(opts.engine.ctx, decoded, true) : decoded);
    progress[i] = { ...progress[i], status: "done", fraction: 1 };
    emit();
  }
  throwIfAborted(opts.signal);
  return buffers;
}

/** Decode a reference track and measure its loudness. Its audio is never mixed into the stems. */
export async function analyseReference(file: File, engine: Engine): Promise<{ reference: Reference; buffer: AudioBuffer }> {
  const buffer = await engine.decode(await file.arrayBuffer());
  const pool = new AnalysisPool(1);
  try {
    // Copies, because the pool hands its input to a worker and the buffer must stay playable.
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).slice());
    const { result } = await pool.analyze(channels, buffer.sampleRate);
    const name = file.name.replace(/\.[^.]+$/, "").replace(/[_]+/g, " ").trim() || "reference";
    return { reference: { name, fileName: file.name, integrated: result.integrated, duration: buffer.duration }, buffer };
  } finally {
    pool.terminate();
  }
}

/** Decode a saved session's reference, if it has one. */
export async function openReference(project: Project, audio: Map<string, Blob>, engine: Engine): Promise<AudioBuffer | null> {
  const blob = audio.get(REFERENCE_KEY);
  if (!project.reference || !blob) return null;
  return engine.decode(await blob.arrayBuffer());
}

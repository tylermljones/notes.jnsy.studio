// Getting notes in and out: the .stemnotes file, share links, a plain-text list and DAW markers.
// Pure apart from CompressionStream (in every current browser and in Node 18+), so it runs in Node tests.
// The file format is versioned because other tools (the planned DAW plugin) read it too.

import type { Note, Project, StemKind } from "./db";

export const FORMAT = "stem-notes";
export const FORMAT_VERSION = 1;
export const FILE_EXTENSION = ".stemnotes";
/** Links longer than this get unreliable in some mail and chat apps, so we suggest the file instead. */
export const MAX_LINK_CHARS = 8000;
/** The part of a share link after `#`. Browsers never send it to a server. */
export const LINK_PREFIX = "notes=";

export const isNotesFileName = (name: string) => name.toLowerCase().endsWith(FILE_EXTENSION);

export type FileStem = { id: string; name: string; fileName: string; kind: StemKind; duration: number };

export type NotesFile = {
  format: typeof FORMAT;
  version: typeof FORMAT_VERSION;
  exportedAt: number;
  session: { id: string; name: string; duration: number; stems: FileStem[] };
  notes: Note[];
};

export function buildNotesFile(p: Project, now = Date.now()): NotesFile {
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    exportedAt: now,
    session: {
      id: p.id,
      name: p.name,
      duration: p.mix.duration,
      stems: [...p.stems]
        .sort((a, b) => a.order - b.order)
        .map((s) => ({ id: s.id, name: s.name, fileName: s.fileName, kind: s.kind, duration: s.analysis.duration })),
    },
    notes: [...p.notes].sort((a, b) => a.start - b.start),
  };
}

export class NotesFileError extends Error {}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback: number) => (typeof v === "number" && isFinite(v) ? v : fallback);
const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback);

/** Read and check a notes file. Throws NotesFileError with a message fit to show. */
export function parseNotesFile(input: unknown): NotesFile {
  const raw = typeof input === "string" ? safeJson(input) : input;
  if (!isObj(raw) || raw.format !== FORMAT) throw new NotesFileError("That isn't a Stem Notes file.");
  const version = num(raw.version, 0);
  if (version > FORMAT_VERSION) throw new NotesFileError("That file was made by a newer Stem Notes. Reload the page and try again.");
  if (version < 1) throw new NotesFileError("That Stem Notes file is damaged.");
  const s = isObj(raw.session) ? raw.session : {};
  const stems: FileStem[] = (Array.isArray(s.stems) ? s.stems : []).filter(isObj).map((x) => ({
    id: str(x.id),
    name: str(x.name, "stem"),
    fileName: str(x.fileName),
    kind: str(x.kind, "other") as StemKind,
    duration: num(x.duration, 0),
  }));
  const notes: Note[] = (Array.isArray(raw.notes) ? raw.notes : [])
    .filter(isObj)
    .filter((n) => typeof n.id === "string" && typeof n.start === "number")
    .map((n) => {
      const start = Math.max(0, num(n.start, 0));
      const end = typeof n.end === "number" && n.end > start ? n.end : null;
      return {
        id: n.id as string,
        start,
        end,
        text: str(n.text),
        resolved: n.resolved === true,
        createdAt: num(n.createdAt, 0),
        stemId: typeof n.stemId === "string" ? n.stemId : null,
        ...(typeof n.updatedAt === "number" && isFinite(n.updatedAt) ? { updatedAt: n.updatedAt } : {}),
      };
    });
  return {
    format: FORMAT,
    version: FORMAT_VERSION,
    exportedAt: num(raw.exportedAt, 0),
    session: { id: str(s.id), name: str(s.name, "untitled"), duration: num(s.duration, 0), stems },
    notes,
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new NotesFileError("That file couldn't be read. Is it a .stemnotes file?");
  }
}

const norm = (s: string) => s.trim().toLowerCase();

/**
 * Which stem in this session each stem in the file refers to: same id, else same name, else same file name.
 * Unmatched stems map to null, and their notes land on the mix.
 */
export function matchStems(fileStems: FileStem[], project: Pick<Project, "stems">): Map<string, string | null> {
  const out = new Map<string, string | null>();
  const used = new Set<string>();
  const pick = (test: (s: Project["stems"][number], f: FileStem) => boolean, f: FileStem) =>
    project.stems.find((s) => !used.has(s.id) && test(s, f));
  for (const f of fileStems) {
    const hit =
      pick((s) => s.id === f.id, f) ??
      pick((s) => norm(s.name) === norm(f.name), f) ??
      (f.fileName ? pick((s) => norm(s.fileName) === norm(f.fileName), f) : undefined);
    if (hit) used.add(hit.id);
    out.set(f.id, hit?.id ?? null);
  }
  return out;
}

export type MergeResult = {
  notes: Note[];
  added: number;
  updated: number;
  /** Notes whose stem wasn't found in this session, so they went on the mix. */
  movedToMix: number;
};

/**
 * Bring a file's notes into a session. New notes are added. A note that's already here (same id) takes the
 * file's text and done state, so a reply with ticked-off notes updates them. Nothing is ever deleted.
 */
export function mergeNotes(project: Pick<Project, "stems" | "notes">, file: NotesFile): MergeResult {
  const stemMap = matchStems(file.session.stems, project);
  const byId = new Map(project.notes.map((n) => [n.id, n]));
  let added = 0;
  let updated = 0;
  let movedToMix = 0;
  for (const incoming of file.notes) {
    let stemId: string | null = null;
    if (incoming.stemId !== null) {
      stemId = stemMap.get(incoming.stemId) ?? (project.stems.some((s) => s.id === incoming.stemId) ? incoming.stemId : null);
      if (stemId === null) movedToMix++;
    }
    const existing = byId.get(incoming.id);
    if (!existing) {
      byId.set(incoming.id, { ...incoming, stemId });
      added++;
    } else if (existing.text !== incoming.text || existing.resolved !== incoming.resolved) {
      byId.set(incoming.id, { ...existing, text: incoming.text, resolved: incoming.resolved });
      updated++;
    }
  }
  const notes = [...byId.values()].sort((a, b) => a.start - b.start);
  return { notes, added, updated, movedToMix };
}

/** How well a saved session fits a notes file: 0 (no) to 1 (same session). */
export function sessionMatchScore(
  session: { id: string; name: string; duration: number; stemCount: number },
  file: NotesFile,
): number {
  if (session.id === file.session.id) return 1;
  const sameLength = Math.abs(session.duration - file.session.duration) < 0.5;
  if (!sameLength) return 0;
  let score = 0.5;
  if (norm(session.name) === norm(file.session.name)) score += 0.3;
  if (session.stemCount === file.session.stems.length) score += 0.15;
  return score;
}

// ---- Share links ----

function toBase64Url(bytes: Uint8Array) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string) {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const out = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

/** A link's `#` part: the notes file, compressed. Text fields only, never audio. */
export async function encodeLinkHash(file: NotesFile): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(file));
  return LINK_PREFIX + toBase64Url(await pipe(json, new CompressionStream("deflate-raw")));
}

/** Null if the hash isn't a notes link. Throws NotesFileError if it is one but is damaged. */
export async function decodeLinkHash(hash: string): Promise<NotesFile | null> {
  const h = hash.replace(/^#/, "");
  if (!h.startsWith(LINK_PREFIX)) return null;
  try {
    const bytes = await pipe(fromBase64Url(h.slice(LINK_PREFIX.length)), new DecompressionStream("deflate-raw"));
    return parseNotesFile(new TextDecoder().decode(bytes));
  } catch (e) {
    if (e instanceof NotesFileError) throw e;
    throw new NotesFileError("That notes link is incomplete. Ask for it again, or for the .stemnotes file.");
  }
}

// ---- Plain text ----

/** m:ss.t, or h:mm:ss.t past an hour. Matches the editor's clock. */
export function formatStamp(t: number) {
  const tenths = Math.floor(Math.max(0, t) * 10 + 1e-6);
  const s = Math.floor(tenths / 10);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${ss}.${tenths % 10}`;
}

const stemNameIn = (file: NotesFile, stemId: string | null) =>
  stemId === null ? "mix" : file.session.stems.find((s) => s.id === stemId)?.name ?? "mix";

/** A tidy numbered list to paste into an email or message. */
export function notesAsText(file: NotesFile, { openOnly = false } = {}) {
  const all = [...file.notes].sort((a, b) => a.start - b.start);
  const open = all.filter((n) => !n.resolved).length;
  const lines = [`${file.session.name} · ${formatStamp(file.session.duration).replace(/\.\d$/, "")} · ${open} open of ${all.length}`, ""];
  all.forEach((n, i) => {
    if (openOnly && n.resolved) return;
    const time = formatStamp(n.start) + (n.end !== null ? `–${formatStamp(n.end)}` : "");
    const [first, ...rest] = (n.text.trim() || "(no text)").split(/\r?\n/);
    lines.push(`${i + 1}. ${time} · ${stemNameIn(file, n.stemId)} · ${first}${n.resolved ? " (done)" : ""}`);
    for (const r of rest) lines.push(`   ${r}`);
  });
  return lines.join("\n") + "\n";
}

// ---- DAW markers (Standard MIDI File) ----

export type MarkerOptions = {
  /** The DAW project's tempo. Markers are placed in beats, so this must match for them to land on time. */
  bpm: number;
  /** The bar where the song starts in the DAW (1 = the very start). Assumes 4/4. */
  startBar: number;
  openOnly: boolean;
};

export const PPQ = 960;

function varLen(n: number): number[] {
  const bytes = [n & 0x7f];
  while ((n >>= 7)) bytes.unshift((n & 0x7f) | 0x80);
  return bytes;
}

/** Marker text: one line, plain characters most DAWs show correctly, kept short. */
export function markerLabel(index: number, stem: string, text: string, max = 64) {
  const clean = (text.trim() || "(no text)")
    .replace(/\s+/g, " ")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/[^\x20-\x7e]/g, "");
  const label = `${index} ${stem}: ${clean}`;
  return label.length > max ? `${label.slice(0, max - 3).trimEnd()}...` : label;
}

/** A one-track MIDI file holding only a tempo, a 4/4 time signature and one marker per note. */
export function markersMidi(file: NotesFile, opts: MarkerOptions): Uint8Array {
  const bpm = Math.min(400, Math.max(20, opts.bpm || 120));
  const startTick = Math.max(0, Math.round((opts.startBar || 1) - 1)) * 4 * PPQ;
  const ticksPerSecond = (bpm / 60) * PPQ;
  const usPerBeat = Math.round(60_000_000 / bpm);

  const events: { tick: number; bytes: number[] }[] = [
    { tick: 0, bytes: [0xff, 0x51, 0x03, (usPerBeat >> 16) & 0xff, (usPerBeat >> 8) & 0xff, usPerBeat & 0xff] },
    { tick: 0, bytes: [0xff, 0x58, 0x04, 4, 2, 24, 8] },
    { tick: 0, bytes: [0xff, 0x03, ...metaText(file.session.name.slice(0, 64) || "Stem Notes")] },
  ];
  const sorted = [...file.notes].sort((a, b) => a.start - b.start);
  sorted.forEach((n, i) => {
    if (opts.openOnly && n.resolved) return;
    const label = markerLabel(i + 1, stemNameIn(file, n.stemId), n.text);
    events.push({ tick: startTick + Math.round(n.start * ticksPerSecond), bytes: [0xff, 0x06, ...metaText(label)] });
  });
  events.sort((a, b) => a.tick - b.tick);

  const track: number[] = [];
  let last = 0;
  for (const e of events) {
    track.push(...varLen(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  track.push(0x00, 0xff, 0x2f, 0x00);

  const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
  const header = [0x4d, 0x54, 0x68, 0x64, ...u32(6), 0, 0, 0, 1, (PPQ >> 8) & 0xff, PPQ & 0xff];
  return new Uint8Array([...header, 0x4d, 0x54, 0x72, 0x6b, ...u32(track.length), ...track]);
}

function metaText(text: string) {
  const bytes = [...new TextEncoder().encode(text)];
  return [...varLen(bytes.length), ...bytes];
}

/** Safe file name stem, from a session name. */
export function fileBaseName(name: string) {
  return name.trim().replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, " ").slice(0, 80) || "stem notes";
}

import type { Note } from "./db.ts";
import { JOURNAL_TYPES, type Journal } from "./journal.ts";

export const JOURNAL_FORMAT = "creative-journal";
export const JOURNAL_VERSION = 1;
export const JOURNAL_FILE_EXTENSION = ".journal";

/** The file isn't a journal backup, or is damaged. The message is safe to show. */
export class JournalFileError extends Error {}

type Entry = { key: string; type: string; size: number };
type Header = {
  format: typeof JOURNAL_FORMAT;
  version: number;
  journal: Journal;
  /** Notes pinned to the draft's waveform (music). The audio itself travels as the `session/audio` entry. */
  session: { notes: Note[] } | null;
  entries: Entry[];
};

const MAX_HEADER_BYTES = 64 * 1024 * 1024;

/**
 * One file: 8 bytes saying how long the header is, the header as JSON, then every stored file one after the other.
 * Built from Blobs so big audio is never turned into one giant string.
 */
export function packJournal(journal: Journal, files: Map<string, Blob>, session: { notes: Note[] } | null): Blob {
  const keys = [...files.keys()];
  const header: Header = {
    format: JOURNAL_FORMAT,
    version: JOURNAL_VERSION,
    journal,
    session,
    entries: keys.map((key) => ({ key, type: files.get(key)!.type, size: files.get(key)!.size })),
  };
  const json = new TextEncoder().encode(JSON.stringify(header));
  const length = new Uint8Array(8);
  new DataView(length.buffer).setBigUint64(0, BigInt(json.byteLength), true);
  return new Blob([length, json, ...keys.map((k) => files.get(k)!)], { type: "application/octet-stream" });
}

// Every list entry is read by its id, so one that isn't an object with an id would break the journal page and sync.
const isList = (v: unknown): v is { id: string; layers?: unknown }[] =>
  Array.isArray(v) && v.every((x) => !!x && typeof x === "object" && typeof x.id === "string");

const looksLikeJournal = (j: unknown): j is Journal => {
  const o = j as Journal | null;
  return (
    !!o &&
    typeof o === "object" &&
    typeof o.id === "string" &&
    typeof o.name === "string" &&
    JOURNAL_TYPES.some((t) => t.id === o.type) &&
    !!o.brief &&
    typeof o.brief === "object" &&
    isList(o.taste) &&
    isList(o.assets) &&
    isList(o.auditNotes) &&
    (o.releaseItems === undefined || isList(o.releaseItems)) &&
    (o.sketches === undefined || (isList(o.sketches) && o.sketches.every((k) => isList(k.layers))))
  );
};

export async function readJournalFile(file: Blob): Promise<{ journal: Journal; entries: Map<string, Blob>; sessionNotes: Note[] | null }> {
  const notJournal = () => new JournalFileError("That isn't a journal backup file.");
  if (file.size < 8) throw notJournal();
  const headerLength = Number(new DataView(await file.slice(0, 8).arrayBuffer()).getBigUint64(0, true));
  if (!Number.isSafeInteger(headerLength) || headerLength <= 0 || headerLength > MAX_HEADER_BYTES || 8 + headerLength > file.size) throw notJournal();

  let header: Header;
  try {
    header = JSON.parse(await file.slice(8, 8 + headerLength).text());
  } catch {
    throw notJournal();
  }
  if (!header || header.format !== JOURNAL_FORMAT || !looksLikeJournal(header.journal) || !Array.isArray(header.entries)) throw notJournal();
  if (typeof header.version !== "number" || header.version > JOURNAL_VERSION)
    throw new JournalFileError("That backup was made by a newer version of this app. Update and try again.");

  const entries = new Map<string, Blob>();
  let at = 8 + headerLength;
  for (const e of header.entries) {
    if (typeof e?.key !== "string" || !Number.isSafeInteger(e.size) || e.size < 0) throw notJournal();
    if (at + e.size > file.size) throw new JournalFileError("That backup is incomplete: the file looks cut short.");
    entries.set(e.key, file.slice(at, at + e.size, e.type || undefined));
    at += e.size;
  }
  if (at !== file.size) throw new JournalFileError("That backup is incomplete or damaged.");
  return { journal: header.journal, entries, sessionNotes: header.session?.notes ?? null };
}

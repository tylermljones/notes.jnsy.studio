// Live links: notes shared through our server, encrypted so the server can't read them.
//
// A live link is https://notes.jnsy.studio/#live=<key>. The key (32 random bytes) stays after the `#`,
// which browsers never send anywhere. From it both sides derive:
//   - the room id the server files the notes under,
//   - a write token the server checks before accepting changes (it stores only the token's hash),
//   - the encryption key.
// The server sees the room id, the write token's hash, a version number and an encrypted blob. Nothing else.
//
// Pure (no browser APIs beyond getRandomValues), so it runs in Node tests. The plugin mirrors this exactly:
// keep tests/fixtures/live-vectors.json in step.

import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import type { Note, Project } from "./db";
import { FORMAT, FORMAT_VERSION, matchStems, parseNotesFile, type NotesFile } from "./exchange.ts";

export const LIVE_PREFIX = "live=";
export const KEY_BYTES = 32;
const NONCE_BYTES = 24;
const SALT = new TextEncoder().encode("stem-notes-live-v1");

export type LiveKeys = {
  /** The secret in the link, base64url. */
  key: string;
  /** Where the server files this room, base64url (22 characters). */
  room: string;
  /** Proves to the server you may change the room. Sent as a bearer token. */
  writeToken: string;
  /** Encrypts and decrypts the notes. Never leaves the device. */
  encKey: Uint8Array;
};

export function toBase64Url(bytes: Uint8Array) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(text: string) {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error("not base64url");
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

const derive = (key: Uint8Array, info: string, length: number) => hkdf(sha256, key, SALT, new TextEncoder().encode(info), length);

export function newLiveKey(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(KEY_BYTES)));
}

export function liveKeys(key: string): LiveKeys {
  const raw = fromBase64Url(key);
  if (raw.length !== KEY_BYTES) throw new Error("bad live key");
  return {
    key,
    room: toBase64Url(derive(raw, "room", 16)),
    writeToken: toBase64Url(derive(raw, "write", 32)),
    encKey: derive(raw, "encrypt", 32),
  };
}

/** What the server stores to check a write token: sha256, hex. */
export const writeTokenHash = (writeToken: string) =>
  Array.from(sha256(new TextEncoder().encode(writeToken)), (b) => b.toString(16).padStart(2, "0")).join("");

/** Encrypt a notes file. The room id is bound in, so a blob can't be moved to another room. */
export function encryptNotes(file: NotesFile, keys: LiveKeys, nonce = crypto.getRandomValues(new Uint8Array(NONCE_BYTES))): string {
  const plain = new TextEncoder().encode(JSON.stringify(file));
  const sealed = xchacha20poly1305(keys.encKey, nonce, new TextEncoder().encode(keys.room)).encrypt(plain);
  const out = new Uint8Array(nonce.length + sealed.length);
  out.set(nonce);
  out.set(sealed, nonce.length);
  return toBase64Url(out);
}

export class LiveDecryptError extends Error {}

export function decryptNotes(blob: string, keys: LiveKeys): NotesFile {
  let plain: Uint8Array;
  try {
    const bytes = fromBase64Url(blob);
    plain = xchacha20poly1305(keys.encKey, bytes.subarray(0, NONCE_BYTES), new TextEncoder().encode(keys.room)).decrypt(bytes.subarray(NONCE_BYTES));
  } catch {
    throw new LiveDecryptError("These notes couldn't be unlocked. Check the live link is complete.");
  }
  return parseNotesFile(new TextDecoder().decode(plain));
}

// ---- Links ----

export const liveLinkHash = (key: string) => `#${LIVE_PREFIX}${key}`;

/** The key from a live link, a `#live=...` hash, or null if it isn't one. */
export function liveKeyFrom(text: string): string | null {
  const m = text.match(/(?:^|[#&])live=([A-Za-z0-9_-]{43})(?:$|[&\s])/);
  return m ? m[1] : null;
}

// ---- Merging ----

const sameNote = (a: Note, b: Note) =>
  a.start === b.start && a.end === b.end && a.text === b.text && a.resolved === b.resolved && a.stemId === b.stemId;

/**
 * Three-way merge of note lists. `base` is what both sides last agreed on.
 * A note changed on one side takes that side's version. Changed on both: the later `updatedAt` wins
 * (the remote one if neither says). Deleted on one side and untouched on the other: it's deleted.
 * Deleted on one side but edited on the other: the edit wins, so no one's work silently disappears.
 */
export function mergeNotes3(base: Note[], local: Note[], remote: Note[]): Note[] {
  const B = new Map(base.map((n) => [n.id, n]));
  const L = new Map(local.map((n) => [n.id, n]));
  const R = new Map(remote.map((n) => [n.id, n]));
  const out: Note[] = [];
  for (const id of new Set([...L.keys(), ...R.keys(), ...B.keys()])) {
    const b = B.get(id);
    const l = L.get(id);
    const r = R.get(id);
    const lChanged = !b ? !!l : !l || !sameNote(l, b);
    const rChanged = !b ? !!r : !r || !sameNote(r, b);
    let pick: Note | undefined;
    if (!lChanged) pick = r; // only the remote side moved (or nothing did)
    else if (!rChanged) pick = l;
    else if (!l) pick = r; // deleted here, edited there: keep the edit
    else if (!r) pick = l; // edited here, deleted there: keep the edit
    else pick = (l.updatedAt ?? 0) > (r.updatedAt ?? 0) ? l : r;
    if (pick) out.push(pick);
  }
  return out.sort((a, b) => a.start - b.start);
}

export const sameNotes = (a: Note[], b: Note[]) =>
  a.length === b.length && a.every((n) => { const m = b.find((x) => x.id === n.id); return !!m && sameNote(n, m); });

// ---- Syncing a session with the shared copy ----

/** Kept with a session while it's shared live. `base` is the shared copy as of the last sync. */
export type LiveState = { key: string; version: number; base: NotesFile | null };

type SessionLike = Pick<Project, "id" | "name" | "stems" | "notes"> & { mix: { duration: number } };

export type SyncResult = {
  /** The shared copy to send, in the shared copy's stem ids. */
  doc: NotesFile;
  /** This session's notes after the merge, in its own stem ids. */
  notes: Note[];
  /** True if this session's notes changed. */
  localChanged: boolean;
  /** True if `doc` differs from `remote`, so it needs sending. */
  remoteChanged: boolean;
};

/**
 * Merge this session with the shared copy. Each side names stems by its own ids, so notes are
 * translated: the shared copy keeps the ids of whoever started it, and stems that only exist here are added to it.
 * A note on a stem this session doesn't have shows on the mix here but keeps its stem in the shared copy.
 */
export function syncSession(session: SessionLike, base: NotesFile | null, remote: NotesFile | null, now = Date.now()): SyncResult {
  const docStems = [...(remote?.session.stems ?? base?.session.stems ?? [])];
  const toLocal = matchStems(docStems, session);
  const toDoc = new Map<string, string>();
  for (const [docId, localId] of toLocal) if (localId) toDoc.set(localId, docId);
  for (const s of [...session.stems].sort((a, b) => a.order - b.order)) {
    if (toDoc.has(s.id)) continue;
    docStems.push({ id: s.id, name: s.name, fileName: s.fileName, kind: s.kind, duration: s.analysis.duration });
    toDoc.set(s.id, s.id);
    toLocal.set(s.id, s.id);
  }
  const baseById = new Map((base?.notes ?? []).map((n) => [n.id, n]));
  const remoteById = new Map((remote?.notes ?? []).map((n) => [n.id, n]));
  const localDoc = session.notes.map((n): Note => {
    if (n.stemId !== null) return { ...n, stemId: toDoc.get(n.stemId) ?? n.stemId };
    // On the mix here: if the shared copy had it on a stem we don't have, leave it there.
    const was = (baseById.get(n.id) ?? remoteById.get(n.id))?.stemId;
    return { ...n, stemId: was && !toLocal.get(was) ? was : null };
  });
  const merged = mergeNotes3(base?.notes ?? [], localDoc, remote?.notes ?? []);
  const notes = merged.map((n) => ({ ...n, stemId: n.stemId === null ? null : (toLocal.get(n.stemId) ?? null) }));
  const doc: NotesFile = {
    format: FORMAT,
    version: FORMAT_VERSION,
    exportedAt: now,
    session: {
      id: remote?.session.id ?? base?.session.id ?? session.id,
      name: remote?.session.name ?? base?.session.name ?? session.name,
      duration: remote?.session.duration || session.mix.duration,
      stems: docStems,
    },
    notes: merged,
  };
  const remoteChanged = !remote || remote.session.stems.length !== docStems.length || !sameNotes(merged, remote.notes);
  return { doc, notes, localChanged: !sameNotes(notes, session.notes), remoteChanged };
}

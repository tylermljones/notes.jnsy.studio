// Sends this device's pictures to the sync room as small encrypted copies, and fetches the other device's.
// Works in Node too, so tests can drive it with fake ports. Nothing here changes or deletes an original.

import { getDb } from "./db.ts";
import { getFile, putFile } from "./journalDb.ts";
import { decryptPicture, encryptPicture, pictureId, syncKeys, type LiveKeys } from "./live.ts";
import { picturesIn, syncedSlot, type PictureRef } from "./pictures.ts";
import { shrinkPicture } from "./pictureShrink.ts";
import { sentPictures } from "./picturesSent.ts";

export type PicturePorts = {
  refs: () => Promise<PictureRef[]>;
  get: (journalId: string, slot: string) => Promise<Blob | null>;
  put: (journalId: string, slot: string, blob: Blob) => Promise<void>;
  shrink: (blob: Blob) => Promise<Blob | null>;
  /** Ids that never need sending again. */
  done: { has: (id: string) => boolean; add: (id: string) => void };
  fetch: typeof fetch;
  now: () => number;
};

const browserPorts: PicturePorts = {
  refs: async () => (await (await getDb()).getAll("journals")).flatMap(picturesIn),
  get: getFile,
  put: putFile,
  shrink: shrinkPicture,
  done: sentPictures,
  fetch: (input, init) => globalThis.fetch(input, init),
  now: Date.now,
};

let problem: string | null = null;
const listeners = new Set<() => void>();

/** Why pictures aren't syncing, or null. */
export const pictureProblem = (): string | null => problem;

export function onPictureProblem(fn: () => void): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

function setProblem(next: string | null) {
  if (next === problem) return;
  problem = next;
  for (const fn of listeners) fn();
}

const pictureUrl = (room: string, id: string) => `/api/sync/${room}/picture/${id}`;

/** After "too many requests". */
const BUSY_WAIT_MS = 60_000;
/** After "storage is off or full". */
const UNAVAILABLE_WAIT_MS = 5 * 60_000;

/**
 * Uploads every original that hasn't been sent, one at a time. Call it after each text sync.
 * A call made while it's running gets the same run. It never throws.
 */
export function createUploader(ports: PicturePorts = browserPorts): (key: string) => Promise<void> {
  let running: Promise<void> | null = null;
  let lastKey: string | null = null;
  let waitUntil = 0;
  // Pictures that failed on this device. Not `done`: a reload gives them another go.
  const broken = new Set<string>();

  /** The bytes to send, or null if there's nothing to send for this picture. */
  const prepare = async (ref: PictureRef, keys: LiveKeys, id: string): Promise<Uint8Array | null> => {
    try {
      const original = await ports.get(ref.journalId, ref.slot);
      if (!original) return null;
      const small = await ports.shrink(original);
      if (!small) {
        ports.done.add(id);
        return null;
      }
      return encryptPicture(new Uint8Array(await small.arrayBuffer()), keys, id);
    } catch {
      // One bad picture mustn't hold up the ones after it.
      broken.add(id);
      return null;
    }
  };

  const run = async (key: string) => {
    // A different sync link has its own room and storage.
    if (key !== lastKey) {
      lastKey = key;
      waitUntil = 0;
      setProblem(null);
    }
    if (ports.now() < waitUntil) return;
    const keys = syncKeys(key);
    for (const ref of await ports.refs()) {
      if (ref.elsewhere) continue;
      const id = pictureId(keys, ref);
      if (ports.done.has(id) || broken.has(id)) continue;
      const sealed = await prepare(ref, keys, id);
      if (!sealed) continue;
      const res = await ports.fetch(pictureUrl(keys.room, id), {
        method: "PUT",
        headers: { authorization: `Bearer ${keys.writeToken}`, "content-type": "application/octet-stream" },
        body: sealed as Uint8Array<ArrayBuffer>,
      });
      if (res.status === 204) {
        ports.done.add(id);
        setProblem(null);
      } else if (res.status === 413) {
        // It will never fit, so don't ask again.
        ports.done.add(id);
      } else {
        if (res.status === 429) waitUntil = ports.now() + BUSY_WAIT_MS;
        if (res.status === 503 || res.status === 507) {
          waitUntil = ports.now() + UNAVAILABLE_WAIT_MS;
          setProblem("Pictures can't sync right now.");
        }
        return;
      }
    }
    // Got through them all, so nothing is stopping pictures now.
    setProblem(null);
  };

  return (key) =>
    (running ??= run(key)
      // Network or storage trouble: the next sync tries again, and text sync mustn't notice.
      .catch(() => undefined)
      .finally(() => {
        running = null;
      }));
}

/**
 * The other device's picture: the cached copy, or a download. Null if it can't be had right now.
 * `key` is null when sync is off, and then only the cache is used.
 */
export async function fetchPicture(key: string | null, ref: { journalId: string; slot: string; version: string }, ports: PicturePorts = browserPorts): Promise<Blob | null> {
  try {
    const slot = syncedSlot(ref.slot, ref.version);
    const cached = await ports.get(ref.journalId, slot);
    if (cached) return cached;
    if (!key) return null;
    const keys = syncKeys(key);
    const id = pictureId(keys, ref);
    const res = await ports.fetch(pictureUrl(keys.room, id), { headers: { authorization: `Bearer ${keys.writeToken}` }, cache: "no-store" });
    if (!res.ok) return null;
    const plain = decryptPicture(new Uint8Array(await res.arrayBuffer()), keys, id);
    const picture = new Blob([plain as Uint8Array<ArrayBuffer>], { type: "image/jpeg" });
    // No room to keep it is no reason not to show it.
    await ports.put(ref.journalId, slot, picture).catch(() => undefined);
    return picture;
  } catch {
    return null;
  }
}

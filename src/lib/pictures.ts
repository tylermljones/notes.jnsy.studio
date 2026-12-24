// Which pictures sync between devices, and what their copies are called. Pure, so it runs in Node tests.

import type { Journal } from "./journal.ts";

/** Most a stored picture may weigh. */
export const MAX_PICTURE_BYTES = 1024 * 1024;
/** What `encryptPicture` adds: a 24 byte nonce and a 16 byte check tag. */
const SEAL_BYTES = 24 + 16;
/** Most a shrunk picture may weigh before it's encrypted. */
export const MAX_SHRUNK_BYTES = MAX_PICTURE_BYTES - SEAL_BYTES;
/** Most all the pictures of one sync link may weigh together. */
export const MAX_ROOM_PICTURE_BYTES = 200 * 1024 * 1024;
/** Most for every sync link together: under the free store's 1 GB, past which it's switched off for a month. */
export const MAX_TOTAL_PICTURE_BYTES = 900 * 1024 * 1024;

/** Downloaded copies live under this in the `files` store, so they can't overwrite an original. */
export const SYNCED_PREFIX = "synced/";

export type PictureRef = { journalId: string; slot: string; version: string; elsewhere: boolean };

// Assets don't record a type, only a name.
const PICTURE_NAME = /\.(jpe?g|png|webp|gif|avif|heic|heif|bmp)$/i;

/** Every picture in a journal. `elsewhere` means the original is on another device. */
export function picturesIn(j: Journal): PictureRef[] {
  const out: PictureRef[] = [];
  const add = (slot: string, elsewhere: boolean | undefined, version = "") => out.push({ journalId: j.id, slot, version, elsewhere: !!elsewhere });
  for (const [prefix, items] of [["taste", j.taste], ["release", j.releaseItems ?? []]] as const) {
    for (const t of items) if (t.kind === "image" || (t.kind === "link" && t.preview?.hasImage)) add(`${prefix}/${t.id}`, t.fileElsewhere);
  }
  // Two devices can attach different files to the same asset, so the file name tells their copies apart.
  for (const a of j.assets) if (a.hasFile && PICTURE_NAME.test(a.fileName ?? "")) add(`asset/${a.id}`, a.fileElsewhere, a.fileName);
  // A replaced draft or final keeps its slot, so the time it was added tells the two apart.
  for (const slot of ["draft", "final"] as const) {
    const f = j[slot];
    if (f?.type.startsWith("image/")) add(slot, f.fileElsewhere, String(f.addedAt));
  }
  return out;
}

export const syncedSlot = (slot: string, version: string) => `${SYNCED_PREFIX}${slot}@${version}`;

/** The size to shrink a picture to, so its longest side is at most `max`. Never enlarges. */
export function fitWithin(width: number, height: number, max = 1600): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  const fit = (side: number) => Math.max(1, Math.round(side * scale));
  return { width: fit(width), height: fit(height) };
}

// Synced pictures on the server: encrypted copies, kept per sync room. It can't see what's in them.
// Only someone with the write token of an existing room can reach that room's pictures.

import { del, get, list, put } from "@vercel/blob";
import { handleLive, hashToken, SYNC_LIMITS, type LiveRequest, type LiveResponse, type LiveStore } from "./liveServer.ts";
import { MAX_PICTURE_BYTES, MAX_ROOM_PICTURE_BYTES, MAX_TOTAL_PICTURE_BYTES } from "./pictures.ts";

/** Picture requests per minute per address, counted apart so a big first upload can't stall text sync. */
export const PICTURE_RATE_LIMIT_PER_MINUTE = 60;

export interface PictureStore {
  put(path: string, bytes: Uint8Array): Promise<void>;
  get(path: string): Promise<Uint8Array | null>;
  remove(path: string): Promise<void>;
  removeRoom(room: string): Promise<void>;
}

const roomPrefix = (room: string) => `sync/${room}/`;

export function memoryPictures(): PictureStore {
  const files = new Map<string, Uint8Array>();
  return {
    async put(path, bytes) {
      files.set(path, bytes.slice());
    },
    async get(path) {
      return files.get(path)?.slice() ?? null;
    },
    async remove(path) {
      files.delete(path);
    },
    async removeRoom(room) {
      for (const path of files.keys()) if (path.startsWith(roomPrefix(room))) files.delete(path);
    },
  };
}

/**
 * A private Vercel Blob store. The SDK reads its own credentials from the environment.
 * Every call has a time limit: left alone, the SDK retries for minutes and the server kills the request first.
 */
export function blobPictures({ callMs = 15_000, removeRoomMs = 30_000 } = {}): PictureStore {
  const limit = () => AbortSignal.timeout(callMs);
  return {
    async put(path, bytes) {
      await put(path, Buffer.from(bytes), { access: "private", allowOverwrite: true, contentType: "application/octet-stream", abortSignal: limit() });
    },
    async get(path) {
      // Past the CDN cache, or a picture uploaded just after a miss stays "not found" for a while.
      const found = await get(path, { access: "private", useCache: false, abortSignal: limit() });
      if (!found || found.statusCode !== 200) return null;
      return new Uint8Array(await new Response(found.stream).arrayBuffer());
    },
    async remove(path) {
      await del(path, { abortSignal: limit() });
    },
    async removeRoom(room) {
      // One limit for the whole loop, however many pages there are.
      const abortSignal = AbortSignal.timeout(removeRoomMs);
      let cursor: string | undefined;
      do {
        const page = await list({ prefix: roomPrefix(room), cursor, abortSignal });
        if (page.blobs.length) await del(page.blobs.map((b) => b.url), { abortSignal });
        cursor = page.hasMore ? page.cursor : undefined;
      } while (cursor);
    },
  };
}

/** Blob if it's configured, else memory for tests and local development. */
export function pictureStoreFromEnv(env: Record<string, string | undefined>): PictureStore | null {
  if (env.LIVE_STORE !== "memory" && (env.BLOB_STORE_ID || env.BLOB_READ_WRITE_TOKEN)) return blobPictures();
  if (env.LIVE_STORE === "memory" || env.NODE_ENV !== "production") {
    // Shared, so the route that stops sync deletes from the same store the picture route writes to.
    const shared = globalThis as { memoryPictureStore?: PictureStore };
    return (shared.memoryPictureStore ??= memoryPictures());
  }
  return null;
}

export type PictureRequest = {
  method: string;
  room: string;
  id: string;
  authorization: string | null;
  body: () => Promise<Uint8Array>;
  address: string;
};

export type PictureResponse = { status: number; json?: unknown; bytes?: Uint8Array };

const NAME_RE = /^[A-Za-z0-9_-]{22}$/;
const writeToken = (authorization: string | null) => authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
const refuse = (status: number, error: string): PictureResponse => ({ status, json: { error } });
const unavailable = () => refuse(503, "Pictures can't sync right now.");

/** Where the site-wide picture total is counted. Room names are 22 characters, so this can't be one. */
export const TOTAL_BYTES_KEY = "all";

/** Count an upload against its room and the whole site, or neither if it would pass a limit. */
async function reserve(rooms: LiveStore, room: string, n: number): Promise<boolean> {
  if ((await rooms.addBytes(room, n)) > MAX_ROOM_PICTURE_BYTES) {
    await rooms.addBytes(room, -n);
    return false;
  }
  if ((await rooms.addBytes(TOTAL_BYTES_KEY, n)) > MAX_TOTAL_PICTURE_BYTES) {
    await release(rooms, room, n);
    return false;
  }
  return true;
}

async function release(rooms: LiveStore, room: string, n: number): Promise<void> {
  await rooms.addBytes(room, -n);
  await rooms.addBytes(TOTAL_BYTES_KEY, -n);
}

/** After a room's pictures are deleted: give its bytes back to the site total. */
async function forgetRoom(rooms: LiveStore, room: string): Promise<void> {
  const n = await rooms.addBytes(room, 0);
  if (n > 0) await rooms.addBytes(TOTAL_BYTES_KEY, -n);
  await rooms.clearBytes(room);
}

export async function handlePicture(rooms: LiveStore | null, pictures: PictureStore | null, req: PictureRequest): Promise<PictureResponse> {
  if (!rooms || !pictures) return refuse(503, "Pictures can't sync yet.");
  // Checked before either name goes into a storage key or path.
  if (!NAME_RE.test(req.room) || !NAME_RE.test(req.id)) return refuse(404, "No such picture.");
  if ((await rooms.hit(`pic:${req.address}`)) > PICTURE_RATE_LIMIT_PER_MINUTE) return refuse(429, "Too many requests. Wait a minute.");

  const token = writeToken(req.authorization);
  if (!token) return refuse(401, "Missing write token.");
  const tokenHash = await rooms.tokenHash(req.room);
  if (tokenHash === null) return refuse(404, "No such room.");
  if (tokenHash !== hashToken(token)) return refuse(403, "That link can't change these journals.");

  const path = roomPrefix(req.room) + req.id;

  if (req.method === "GET") {
    try {
      const bytes = await pictures.get(path);
      return bytes ? { status: 200, bytes } : refuse(404, "No such picture.");
    } catch {
      return unavailable();
    }
  }

  if (req.method === "PUT") {
    let bytes: Uint8Array;
    try {
      bytes = await req.body();
    } catch {
      return refuse(400, "Bad request.");
    }
    if (bytes.length === 0) return refuse(400, "Bad request.");
    if (bytes.length > MAX_PICTURE_BYTES) return refuse(413, "That picture is too big to sync.");
    // Counted before storing, so uploads running side by side can't both slip under the cap.
    if (!(await reserve(rooms, req.room, bytes.length))) return refuse(507, "No room left for synced pictures.");
    try {
      await pictures.put(path, bytes);
    } catch (e) {
      // A timed-out upload may still have landed.
      if ((e as Error).name === "TimeoutError") await pictures.remove(path).catch(() => undefined);
      await release(rooms, req.room, bytes.length);
      return unavailable();
    }
    // Stored, so from here the bytes stay counted whatever fails: the count is an upper bound.
    // Sync may have been stopped while this was uploading; don't leave the picture behind.
    const stopped = await rooms.tokenHash(req.room).then((h) => h === null, () => false);
    if (!stopped) return { status: 204 };
    try {
      await pictures.removeRoom(req.room);
      await forgetRoom(rooms, req.room);
    } catch {
      // The count is left, as the pictures may still be there.
    }
    return refuse(404, "No such room.");
  }

  return refuse(405, "Method not allowed.");
}

/** Before a room is stopped, delete its pictures. False means they couldn't be deleted, so keep the room. */
export async function deleteRoomPictures(rooms: LiveStore, pictures: PictureStore | null, room: string, authorization: string | null): Promise<boolean> {
  const token = writeToken(authorization);
  // Anything else is left for the sync route to refuse, with nothing deleted.
  if (!pictures || !token || !NAME_RE.test(room) || (await rooms.tokenHash(room)) !== hashToken(token)) return true;
  // No pictures: don't let a picture store problem stop someone ending sync.
  if ((await rooms.addBytes(room, 0)) <= 0) return true;
  try {
    await pictures.removeRoom(room);
  } catch {
    return false;
  }
  await forgetRoom(rooms, room);
  return true;
}

/** Journal sync requests. Stopping sync takes the pictures with it, and first, so a failure can be retried while the room still exists. */
export async function handleSync(rooms: LiveStore | null, pictures: PictureStore | null, req: LiveRequest, limits = SYNC_LIMITS): Promise<LiveResponse> {
  let hadPictures = false;
  const res = await handleLive(rooms, req, limits, async () => {
    // handleLive only gets here with a store.
    hadPictures = (await rooms!.addBytes(req.room, 0)) > 0;
    return (await deleteRoomPictures(rooms!, pictures, req.room, req.authorization))
      ? null
      : { status: 503, json: { error: "Couldn't delete your synced pictures. Try stopping sync again." } };
  });
  // An upload can land between deleting the pictures and deleting the room, so look once more.
  if (req.method === "DELETE" && res.status === 204 && pictures && hadPictures) {
    try {
      await pictures.removeRoom(req.room);
      await forgetRoom(rooms!, req.room);
    } catch {
      // Sync is already stopped. Nothing to retry from.
    }
  }
  return res;
}

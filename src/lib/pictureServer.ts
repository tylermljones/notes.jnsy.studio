// Synced pictures on the server: encrypted copies, kept per sync room. It can't see what's in them.
// Only someone with the write token of an existing room can reach that room's pictures.

import { del, get, list, put } from "@vercel/blob";
import { hashToken, type LiveStore } from "./liveServer.ts";
import { MAX_PICTURE_BYTES, MAX_ROOM_PICTURE_BYTES } from "./pictures.ts";

/** Picture requests per minute per address, counted apart so a big first upload can't stall text sync. */
export const PICTURE_RATE_LIMIT_PER_MINUTE = 60;

export interface PictureStore {
  put(path: string, bytes: Uint8Array): Promise<void>;
  get(path: string): Promise<Uint8Array | null>;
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
    async removeRoom(room) {
      for (const path of files.keys()) if (path.startsWith(roomPrefix(room))) files.delete(path);
    },
  };
}

/** A private Vercel Blob store. The SDK reads its own credentials from the environment. */
export function blobPictures(): PictureStore {
  return {
    async put(path, bytes) {
      await put(path, Buffer.from(bytes), { access: "private", allowOverwrite: true, contentType: "application/octet-stream" });
    },
    async get(path) {
      const found = await get(path, { access: "private" });
      if (!found || found.statusCode !== 200) return null;
      return new Uint8Array(await new Response(found.stream).arrayBuffer());
    },
    async removeRoom(room) {
      let cursor: string | undefined;
      do {
        const page = await list({ prefix: roomPrefix(room), cursor });
        if (page.blobs.length) await del(page.blobs.map((b) => b.url));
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
    if ((await rooms.addBytes(req.room, bytes.length)) > MAX_ROOM_PICTURE_BYTES) {
      await rooms.addBytes(req.room, -bytes.length);
      return refuse(507, "No room left for synced pictures.");
    }
    try {
      await pictures.put(path, bytes);
      // Sync may have been stopped while this was uploading; don't leave the picture behind.
      if ((await rooms.tokenHash(req.room)) === null) {
        await pictures.removeRoom(req.room);
        await rooms.clearBytes(req.room);
        return refuse(404, "No such room.");
      }
    } catch {
      await rooms.addBytes(req.room, -bytes.length);
      return unavailable();
    }
    return { status: 204 };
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
  await rooms.clearBytes(room);
  return true;
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { handleLive, hashToken, memoryStore, storeFromEnv, SYNC_LIMITS, type LiveStore } from "../src/lib/liveServer.ts";
import { deleteRoomPictures, handlePicture, memoryPictures, PICTURE_RATE_LIMIT_PER_MINUTE, pictureStoreFromEnv, type PictureRequest, type PictureStore } from "../src/lib/pictureServer.ts";
import { MAX_PICTURE_BYTES, MAX_ROOM_PICTURE_BYTES } from "../src/lib/pictures.ts";
import { liveKeys, newLiveKey } from "../src/lib/live.ts";

const keys = liveKeys(newLiveKey());
const other = liveKeys(newLiveKey());
const id = "p".repeat(22);
let address = 0;

const req = (method: string, extra: Partial<PictureRequest> = {}): PictureRequest => ({
  method,
  room: keys.room,
  id,
  authorization: `Bearer ${keys.writeToken}`,
  body: async () => new Uint8Array([1, 2, 3]),
  address: `a${address++}`,
  ...extra,
});

/** A room store that already holds a synced library for each of these keys. */
async function withRooms(...all: (typeof keys)[]): Promise<LiveStore> {
  const rooms = memoryStore();
  for (const k of all) await rooms.put(k.room, hashToken(k.writeToken), 0, "abc", null);
  return rooms;
}

const broken: PictureStore = {
  put: async () => { throw new Error("blob down"); },
  get: async () => { throw new Error("blob down"); },
  removeRoom: async () => { throw new Error("blob down"); },
};

test("picture route: upload then download", async () => {
  const rooms = await withRooms(keys);
  const pictures = memoryPictures();
  assert.deepEqual(await handlePicture(rooms, pictures, req("PUT")), { status: 204 });
  assert.deepEqual(await handlePicture(rooms, pictures, req("GET")), { status: 200, bytes: new Uint8Array([1, 2, 3]) });
  assert.equal((await handlePicture(rooms, pictures, req("GET", { id: "q".repeat(22) }))).status, 404);
  assert.equal(await rooms.addBytes(keys.room, 0), 3);
});

test("picture route: refused without stores, good ids, the right token and an existing room", async () => {
  const rooms = await withRooms(keys);
  let touched = 0;
  const pictures: PictureStore = {
    put: async () => { touched++; },
    get: async () => { touched++; return null; },
    removeRoom: async () => { touched++; },
  };
  for (const [r, p] of [[null, pictures], [rooms, null]] as const) {
    assert.deepEqual(await handlePicture(r, p, req("GET")), { status: 503, json: { error: "Pictures can't sync yet." } });
  }
  for (const method of ["GET", "PUT"]) {
    const call = async (extra: Partial<PictureRequest>) => (await handlePicture(rooms, pictures, req(method, extra))).status;
    assert.equal(await call({ room: "../etc" }), 404);
    assert.equal(await call({ id: "short" }), 404);
    assert.equal(await call({ id: `../${"a".repeat(19)}` }), 404);
    assert.equal(await call({ authorization: null }), 401);
    assert.equal(await call({ authorization: "Bearer nope" }), 401);
    assert.equal(await call({ authorization: `Bearer ${other.writeToken}` }), 403);
    // A valid token for a room that was never created (or was stopped) gets nothing.
    assert.equal(await call({ room: other.room, authorization: `Bearer ${other.writeToken}` }), 404);
  }
  assert.equal((await handlePicture(rooms, pictures, req("DELETE"))).status, 405);
  assert.equal((await handlePicture(rooms, pictures, req("POST"))).status, 405);
  assert.equal(touched, 0);
});

test("picture route: empty, unreadable and oversized uploads", async () => {
  const rooms = await withRooms(keys);
  const pictures = memoryPictures();
  const put = async (body: PictureRequest["body"]) => (await handlePicture(rooms, pictures, req("PUT", { body }))).status;
  assert.equal(await put(async () => new Uint8Array()), 400);
  assert.equal(await put(async () => { throw new Error("cut off"); }), 400);
  assert.equal(await put(async () => new Uint8Array(MAX_PICTURE_BYTES + 1)), 413);
  assert.equal(await rooms.addBytes(keys.room, 0), 0);
  assert.equal(await put(async () => new Uint8Array(MAX_PICTURE_BYTES)), 204);
});

test("picture route: each room has a cap", async () => {
  const rooms = await withRooms(keys, other);
  const pictures = memoryPictures();
  await rooms.addBytes(keys.room, MAX_ROOM_PICTURE_BYTES - 3);
  assert.equal((await handlePicture(rooms, pictures, req("PUT"))).status, 204);
  assert.equal((await handlePicture(rooms, pictures, req("PUT", { id: "q".repeat(22) }))).status, 507);
  assert.equal(await rooms.addBytes(keys.room, 0), MAX_ROOM_PICTURE_BYTES);
  assert.equal(await pictures.get(`sync/${keys.room}/${"q".repeat(22)}`), null);
  assert.equal((await handlePicture(rooms, pictures, req("PUT", { room: other.room, authorization: `Bearer ${other.writeToken}` }))).status, 204);
});

test("picture route: a failing picture store gives 503 and counts nothing", async () => {
  const rooms = await withRooms(keys);
  await rooms.addBytes(keys.room, 10);
  const unavailable = { status: 503, json: { error: "Pictures can't sync right now." } };
  assert.deepEqual(await handlePicture(rooms, broken, req("PUT")), unavailable);
  assert.deepEqual(await handlePicture(rooms, broken, req("GET")), unavailable);
  assert.equal(await rooms.addBytes(keys.room, 0), 10);
});

test("picture route: an upload that lands after sync was stopped is removed again", async () => {
  const rooms = await withRooms(keys);
  const inner = memoryPictures();
  const pictures: PictureStore = {
    ...inner,
    put: async (path, bytes) => {
      await rooms.delete(keys.room, hashToken(keys.writeToken));
      await inner.put(path, bytes);
    },
  };
  assert.equal((await handlePicture(rooms, pictures, req("PUT"))).status, 404);
  assert.equal(await inner.get(`sync/${keys.room}/${id}`), null);
  assert.equal(await rooms.addBytes(keys.room, 0), 0);
});

test("picture route: has its own request budget, so text sync keeps working", async () => {
  const rooms = await withRooms(keys);
  const pictures = memoryPictures();
  assert.equal(PICTURE_RATE_LIMIT_PER_MINUTE, 60);
  for (let i = 0; i < PICTURE_RATE_LIMIT_PER_MINUTE; i++) assert.equal((await handlePicture(rooms, pictures, req("PUT", { address: "x" }))).status, 204);
  assert.equal((await handlePicture(rooms, pictures, req("PUT", { address: "x" }))).status, 429);
  const text = await handleLive(rooms, { method: "GET", room: keys.room, have: null, authorization: null, body: async () => null, address: "x" }, SYNC_LIMITS);
  assert.equal(text.status, 200);
});

test("stop sync: removes only that room's pictures", async () => {
  const rooms = await withRooms(keys, other);
  const pictures = memoryPictures();
  const theirs = { room: other.room, authorization: `Bearer ${other.writeToken}` };
  await handlePicture(rooms, pictures, req("PUT"));
  await handlePicture(rooms, pictures, req("PUT", theirs));

  // Someone without this room's token removes nothing.
  for (const authorization of [null, "Bearer nope", `Bearer ${other.writeToken}`]) {
    assert.equal(await deleteRoomPictures(rooms, pictures, keys.room, authorization), true);
  }
  assert.notEqual(await pictures.get(`sync/${keys.room}/${id}`), null);
  assert.equal(await rooms.addBytes(keys.room, 0), 3);

  assert.equal(await deleteRoomPictures(rooms, pictures, keys.room, `Bearer ${keys.writeToken}`), true);
  assert.equal(await pictures.get(`sync/${keys.room}/${id}`), null);
  assert.equal(await rooms.addBytes(keys.room, 0), 0);
  assert.notEqual(await pictures.get(`sync/${other.room}/${id}`), null);
  assert.equal(await rooms.addBytes(other.room, 0), 3);
});

test("stop sync: only a room with pictures can be held up by the picture store", async () => {
  const rooms = await withRooms(keys);
  const auth = `Bearer ${keys.writeToken}`;
  assert.equal(await deleteRoomPictures(rooms, null, keys.room, auth), true);
  assert.equal(await deleteRoomPictures(rooms, broken, keys.room, auth), true);
  await rooms.addBytes(keys.room, 5);
  assert.equal(await deleteRoomPictures(rooms, null, keys.room, auth), true);
  assert.equal(await deleteRoomPictures(rooms, broken, keys.room, auth), false);
  assert.equal(await rooms.addBytes(keys.room, 0), 5);
});

test("picture store choice, and memory stores shared between routes", () => {
  assert.equal(pictureStoreFromEnv({ NODE_ENV: "production" }), null);
  const memory = pictureStoreFromEnv({ NODE_ENV: "production", LIVE_STORE: "memory", BLOB_STORE_ID: "store_x" });
  assert.ok(memory);
  assert.equal(pictureStoreFromEnv({}), memory);
  for (const env of [{ BLOB_STORE_ID: "store_x" }, { BLOB_READ_WRITE_TOKEN: "t" }]) {
    const blob = pictureStoreFromEnv({ NODE_ENV: "production", ...env });
    assert.ok(blob && blob !== memory);
  }
  const env = { LIVE_STORE: "memory" };
  assert.equal(storeFromEnv(env, "sync"), storeFromEnv(env, "sync"));
  assert.notEqual(storeFromEnv(env, "sync"), storeFromEnv(env));
  assert.notEqual(memoryStore(), memoryStore());
});

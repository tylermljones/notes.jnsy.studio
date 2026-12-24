import { test } from "node:test";
import assert from "node:assert/strict";
import { handleLive, hashToken, memoryStore, RATE_LIMIT_PER_MINUTE, storeFromEnv, SYNC_LIMITS, type LiveStore } from "../src/lib/liveServer.ts";
import { TOTAL_BYTES_KEY, blobPictures, deleteRoomPictures, handlePicture, handleSync, memoryPictures, PICTURE_RATE_LIMIT_PER_MINUTE, pictureStoreFromEnv, type PictureRequest, type PictureStore } from "../src/lib/pictureServer.ts";
import { MAX_PICTURE_BYTES, MAX_ROOM_PICTURE_BYTES, MAX_TOTAL_PICTURE_BYTES } from "../src/lib/pictures.ts";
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
  remove: async () => { throw new Error("blob down"); },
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
    remove: async () => { touched++; },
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

test("stop sync: a picture that lands while the room is being stopped is swept up", async () => {
  const path = `sync/${keys.room}/${id}`;
  const stopRequest = (): Parameters<typeof handleSync>[2] => ({ method: "DELETE", room: keys.room, have: null, authorization: `Bearer ${keys.writeToken}`, body: async () => null, address: `a${address++}` });
  const rooms = await withRooms(keys);
  const inner = memoryPictures();
  await handlePicture(rooms, inner, req("PUT", { id: "q".repeat(22) }));
  // The late upload arrives after the pictures are deleted, while the room is still there.
  let sweeps = 0;
  const late: PictureStore = {
    ...inner,
    removeRoom: async (room) => {
      await inner.removeRoom(room);
      if (++sweeps === 1) assert.equal((await handlePicture(rooms, inner, req("PUT"))).status, 204);
    },
  };
  assert.equal((await handleSync(rooms, late, stopRequest())).status, 204);
  assert.equal(await inner.get(path), null);
  assert.equal(await rooms.addBytes(keys.room, 0), 0);
  assert.equal(sweeps, 2);

  // The sweep is best effort: sync is already stopped, so a failure doesn't change the answer.
  const flaky = await withRooms(keys);
  await handlePicture(flaky, inner, req("PUT"));
  let calls = 0;
  const failsSecond: PictureStore = { ...inner, removeRoom: async () => { if (++calls > 1) throw new Error("blob down"); } };
  assert.equal((await handleSync(flaky, failsSecond, stopRequest())).status, 204);
  assert.equal(calls, 2);

  // A room with no pictures never touches the picture store.
  assert.equal((await handleSync(await withRooms(keys), broken, stopRequest())).status, 204);
});

// ---- The Blob store, against a stubbed network ----

/** Runs `fn` with fake Blob credentials and `fake` in place of fetch. */
async function withFetch(fake: (url: string, init: RequestInit) => Promise<Response>, fn: () => Promise<void>) {
  const { fetch } = globalThis;
  const before = process.env.BLOB_READ_WRITE_TOKEN;
  process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_teststore_secret";
  globalThis.fetch = ((url: unknown, init: RequestInit = {}) => fake(String(url), init)) as typeof fetch;
  try {
    await fn();
  } finally {
    globalThis.fetch = fetch;
    if (before === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
    else process.env.BLOB_READ_WRITE_TOKEN = before;
  }
}

test("blob store: every call gives up within its time limit", { timeout: 10_000 }, async () => {
  await withFetch(
    async () => { throw new TypeError("fetch failed"); },
    async () => {
      const blob = blobPictures({ callMs: 100, removeRoomMs: 100 });
      const path = `sync/${keys.room}/${id}`;
      const started = Date.now();
      await assert.rejects(blob.put(path, new Uint8Array([1])), { name: "TimeoutError" });
      await assert.rejects(blob.remove(path), { name: "TimeoutError" });
      await assert.rejects(blob.removeRoom(keys.room), { name: "TimeoutError" });
      assert.ok(Date.now() - started < 3000);
    },
  );
  // Downloads aren't retried by the SDK; a request that never answers must still be dropped.
  const alive = setInterval(() => undefined, 1000);
  try {
    await withFetch(
      (_url, init) => new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal!.reason))),
      async () => {
        await assert.rejects(blobPictures({ callMs: 100 }).get(`sync/${keys.room}/${id}`), { name: "TimeoutError" });
      },
    );
  } finally {
    clearInterval(alive);
  }
});

test("blob store: removing a room follows the cursor, under one shared time limit", async () => {
  const prefix = `sync/${keys.room}/`;
  const blob = (n: number) => ({ url: `https://teststore.private.blob.vercel-storage.com/${prefix}${n}`, pathname: `${prefix}${n}`, size: 1, uploadedAt: new Date(0).toISOString() });
  const lists: URLSearchParams[] = [];
  const deleted: string[][] = [];
  const signals = new Set<unknown>();
  await withFetch(
    async (url, init) => {
      signals.add(init.signal);
      if (url.includes("/delete")) {
        deleted.push((JSON.parse(String(init.body)) as { urls: string[] }).urls);
        return Response.json({});
      }
      lists.push(new URL(url).searchParams);
      const page = lists.length === 1 ? { blobs: [blob(1), blob(2)], hasMore: true, cursor: "next" } : { blobs: [blob(3)], hasMore: false };
      return Response.json(page);
    },
    async () => {
      await blobPictures().removeRoom(keys.room);
    },
  );
  assert.deepEqual(lists.map((q) => [q.get("prefix"), q.get("cursor")]), [[prefix, null], [prefix, "next"]]);
  assert.deepEqual(deleted, [[blob(1).url, blob(2).url], [blob(3).url]]);
  assert.equal(signals.size, 1);
  assert.ok([...signals][0] instanceof AbortSignal);
});

test("blob store: a missing picture is null, a found one is its bytes, anything else throws", async () => {
  const get = () => blobPictures().get(`sync/${keys.room}/${id}`);
  await withFetch(async () => new Response(null, { status: 404 }), async () => assert.equal(await get(), null));
  await withFetch(async () => new Response(new Uint8Array([4, 5])), async () => assert.deepEqual(await get(), new Uint8Array([4, 5])));
  // Past the CDN cache, so a picture uploaded just after a miss is found.
  await withFetch(async (url) => new Response(null, { status: new URL(url).searchParams.get("cache") === "0" ? 404 : 500 }), async () => assert.equal(await get(), null));
  await withFetch(async () => new Response(null, { status: 500 }), async () => { await assert.rejects(get()); });
});

// ---- Failure handling ----

test("picture route: a timed-out upload deletes what may have landed, other failures don't", async () => {
  const rooms = await withRooms(keys);
  const path = `sync/${keys.room}/${id}`;
  for (const [error, removed] of [[new DOMException("slow", "TimeoutError"), [path]], [new Error("down"), []]] as const) {
    const calls: string[] = [];
    const pictures: PictureStore = {
      ...broken,
      put: async () => { throw error; },
      // A failing cleanup changes nothing.
      remove: async (p) => { calls.push(p); throw new Error("still down"); },
    };
    assert.equal((await handlePicture(rooms, pictures, req("PUT"))).status, 503);
    assert.deepEqual(calls, removed);
    assert.equal(await rooms.addBytes(keys.room, 0), 0);
  }
});

test("picture route: once a picture is stored its bytes stay counted, whatever fails next", async () => {
  // The "is the room still there" check fails: the picture is stored, so it's a success.
  const rooms = await withRooms(keys);
  let reads = 0;
  const flaky: LiveStore = { ...rooms, tokenHash: async (room) => { if (++reads > 1) throw new Error("redis down"); return rooms.tokenHash(room); } };
  assert.equal((await handlePicture(flaky, memoryPictures(), req("PUT"))).status, 204);
  assert.equal(await rooms.addBytes(keys.room, 0), 3);

  // Sync was stopped mid-upload and the cleanup fails.
  const stopped = await withRooms(keys);
  const pictures: PictureStore = { ...broken, put: async () => { await stopped.delete(keys.room, hashToken(keys.writeToken)); } };
  assert.equal((await handlePicture(stopped, pictures, req("PUT"))).status, 404);
  assert.equal(await stopped.addBytes(keys.room, 0), 3);
});

test("stop sync over the rate limit deletes nothing", async () => {
  const rooms = await withRooms(keys);
  const pictures = memoryPictures();
  await handlePicture(rooms, pictures, req("PUT"));
  const stop = (address: string, p: PictureStore = pictures) =>
    handleSync(rooms, p, { method: "DELETE", room: keys.room, have: null, authorization: `Bearer ${keys.writeToken}`, body: async () => null, address });
  for (let i = 0; i < RATE_LIMIT_PER_MINUTE; i++) await rooms.hit("x");
  assert.equal((await stop("x")).status, 429);
  assert.notEqual(await pictures.get(`sync/${keys.room}/${id}`), null);
  assert.equal(await rooms.addBytes(keys.room, 0), 3);

  assert.deepEqual(await stop("y", broken), { status: 503, json: { error: "Couldn't delete your synced pictures. Try stopping sync again." } });
  assert.notEqual(await rooms.tokenHash(keys.room), null);
  assert.equal((await stop("y")).status, 204);
  assert.equal(await pictures.get(`sync/${keys.room}/${id}`), null);
  assert.equal((await stop("y")).status, 404);
});

test("picture total: one limit across every room, given back when sync stops", async () => {
  const rooms = await withRooms(keys, other);
  const pictures = memoryPictures();
  await handlePicture(rooms, pictures, req("PUT"));
  assert.equal(await rooms.addBytes(TOTAL_BYTES_KEY, 0), 3);
  await rooms.addBytes(TOTAL_BYTES_KEY, MAX_TOTAL_PICTURE_BYTES - 3);
  const theirs = { room: other.room, authorization: `Bearer ${other.writeToken}` };
  assert.equal((await handlePicture(rooms, pictures, req("PUT", theirs))).status, 507);
  assert.equal(await rooms.addBytes(other.room, 0), 0);
  assert.equal(await rooms.addBytes(TOTAL_BYTES_KEY, 0), MAX_TOTAL_PICTURE_BYTES);
  assert.equal(await deleteRoomPictures(rooms, pictures, keys.room, `Bearer ${keys.writeToken}`), true);
  assert.equal(await rooms.addBytes(TOTAL_BYTES_KEY, 0), MAX_TOTAL_PICTURE_BYTES - 3);
});

test("stop sync on a room that doesn't exist stores nothing", async () => {
  const rooms = await withRooms(keys);
  const writes: string[] = [];
  const watched: LiveStore = { ...rooms, addBytes: async (room, n) => (writes.push(room), rooms.addBytes(room, n)) };
  const res = await handleSync(watched, memoryPictures(), { method: "DELETE", room: other.room, have: null, authorization: `Bearer ${other.writeToken}`, body: async () => null, address: "x" });
  assert.equal(res.status, 404);
  assert.deepEqual(writes, []);
});

test("picture total: stopping a room many times at once gives its bytes back once", async () => {
  const rooms = await withRooms(keys, other);
  const pictures = memoryPictures();
  await handlePicture(rooms, pictures, req("PUT", { body: async () => new Uint8Array(1000) }));
  await handlePicture(rooms, pictures, req("PUT", { room: other.room, authorization: `Bearer ${other.writeToken}`, body: async () => new Uint8Array(4000) }));
  await Promise.all(Array.from({ length: 4 }, () => deleteRoomPictures(rooms, pictures, keys.room, `Bearer ${keys.writeToken}`)));
  assert.equal(await rooms.addBytes(TOTAL_BYTES_KEY, 0), 4000);
  // An upload that fails after its room was cleared takes nothing more off.
  await rooms.releaseBytes(keys.room, 1000);
  assert.equal(await rooms.addBytes(TOTAL_BYTES_KEY, 0), 4000);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { handleLive, TOTAL_BYTES_KEY, limitsFor, LIVE_LIMITS, MAX_BLOB_CHARS, memoryStore, RATE_LIMIT_PER_MINUTE, ROOM_TTL_SECONDS, SYNC_LIMITS, SYNC_MAX_BLOB_CHARS, type LiveRequest } from "../src/lib/liveServer.ts";
import { liveKeys, newLiveKey } from "../src/lib/live.ts";

const keys = liveKeys(newLiveKey());
const other = liveKeys(newLiveKey());
let address = 0;
const req = (method: string, extra: Partial<LiveRequest> & { json?: unknown } = {}): LiveRequest => ({
  method,
  room: keys.room,
  have: null,
  authorization: `Bearer ${keys.writeToken}`,
  body: async () => extra.json,
  address: `a${address++}`,
  ...extra,
});

test("live server: create, read, 304, stale writes, wrong token, stop", async () => {
  const store = memoryStore();
  assert.deepEqual(await handleLive(store, req("GET")), { status: 200, json: { version: 0 } });
  assert.deepEqual(await handleLive(store, req("PUT", { json: { blob: "abc", baseVersion: 0 } })), { status: 200, json: { version: 1 } });
  assert.deepEqual(await handleLive(store, req("GET", { authorization: null })), { status: 200, json: { version: 1, blob: "abc" } });
  assert.equal((await handleLive(store, req("GET", { have: "1" }))).status, 304);

  // Two writers both building on version 1: the second is told to merge first.
  assert.equal((await handleLive(store, req("PUT", { json: { blob: "def", baseVersion: 1 } }))).status, 200);
  assert.deepEqual(await handleLive(store, req("PUT", { json: { blob: "ghi", baseVersion: 1 } })), { status: 409, json: { error: "Notes changed elsewhere.", version: 2 } });

  // Someone with a different key can't write, take over, or delete.
  assert.equal((await handleLive(store, req("PUT", { authorization: `Bearer ${other.writeToken}`, json: { blob: "x", baseVersion: 2 } }))).status, 403);
  assert.equal((await handleLive(store, req("DELETE", { authorization: `Bearer ${other.writeToken}` }))).status, 404);
  assert.equal((await handleLive(store, req("PUT", { authorization: null, json: { blob: "x", baseVersion: 2 } }))).status, 401);

  assert.equal((await handleLive(store, req("DELETE"))).status, 204);
  assert.deepEqual((await handleLive(store, req("GET"))).json, { version: 0 });
  // A client that was away and tries to keep writing learns it ended.
  assert.equal((await handleLive(store, req("PUT", { json: { blob: "x", baseVersion: 2 } }))).status, 410);
});

test("live server: rejects bad input", async () => {
  const store = memoryStore();
  assert.equal((await handleLive(null, req("GET"))).status, 503);
  assert.equal((await handleLive(store, req("GET", { room: "../etc" }))).status, 404);
  assert.equal((await handleLive(store, req("PUT", { json: { blob: "not base64!", baseVersion: 0 } }))).status, 400);
  assert.equal((await handleLive(store, req("PUT", { json: { blob: "abc", baseVersion: -1 } }))).status, 400);
  assert.equal((await handleLive(store, req("PUT", { body: async () => { throw new Error("bad json"); } }))).status, 400);
  assert.equal((await handleLive(store, req("PUT", { json: { blob: "a".repeat(MAX_BLOB_CHARS + 1), baseVersion: 0 } }))).status, 413);
  assert.equal((await handleLive(store, req("POST"))).status, 405);
});

test("live server: rate limit per address, rooms expire", async () => {
  let now = 0;
  const store = memoryStore(() => now);
  for (let i = 0; i < RATE_LIMIT_PER_MINUTE; i++) assert.equal((await handleLive(store, req("GET", { address: "x" }))).status, 200);
  assert.equal((await handleLive(store, req("GET", { address: "x" }))).status, 429);
  now += 60_000;
  assert.equal((await handleLive(store, req("GET", { address: "x" }))).status, 200);

  await handleLive(store, req("PUT", { json: { blob: "abc", baseVersion: 0 } }));
  now += (ROOM_TTL_SECONDS - 1) * 1000;
  assert.equal((await handleLive(store, req("GET"))).status, 200);
  now += 2000;
  assert.deepEqual((await handleLive(store, req("GET"))).json, { version: 0 });
});

test("sync server: only the room id, token hash, version and blob are stored, under its own prefix", { skip: !process.env.REDIS_TEST_URL }, async () => {
  const { redisUrlStore } = await import("../src/lib/liveServer.ts");
  const syncStore = redisUrlStore(process.env.REDIS_TEST_URL!, "sync");
  const liveStore = redisUrlStore(process.env.REDIS_TEST_URL!);
  const k = liveKeys(newLiveKey());
  const r = (method: string, extra: Partial<LiveRequest> & { json?: unknown } = {}) => req(method, { room: k.room, authorization: `Bearer ${k.writeToken}`, ...extra });
  assert.equal((await handleLive(syncStore, r("PUT", { json: { blob: "abc", baseVersion: 0 } }), SYNC_LIMITS)).status, 200);
  const { createClient } = await import("redis");
  const c = createClient({ url: process.env.REDIS_TEST_URL });
  await c.connect();
  assert.deepEqual(Object.keys(await c.hGetAll(`sync:${k.room}`)).sort(), ["b", "v", "w"]);
  // The audio route can't see, change or re-expire a journal room.
  assert.deepEqual((await handleLive(liveStore, r("GET"))).json, { version: 0 });
  assert.equal(await c.ttl(`sync:${k.room}`), -1);
  assert.equal((await handleLive(syncStore, r("DELETE"), SYNC_LIMITS)).status, 204);
  await c.quit();
  await syncStore.close!();
  await liveStore.close!();
});

test("sync server: bigger cap, clear refusal, never expires, wrong token refused", async () => {
  let now = 0;
  const store = memoryStore(() => now);
  const sync = (method: string, extra: Partial<LiveRequest> & { json?: unknown } = {}) => handleLive(store, req(method, extra), SYNC_LIMITS);

  // A blob the audio route refuses is fine here; one past the sync cap is refused with a plain message.
  const big = "a".repeat(MAX_BLOB_CHARS + 1);
  assert.equal((await handleLive(store, req("PUT", { json: { blob: big, baseVersion: 0 } }))).status, 413);
  assert.deepEqual(await sync("PUT", { json: { blob: big, baseVersion: 0 } }), { status: 200, json: { version: 1 } });
  const tooBig = await sync("PUT", { json: { blob: "a".repeat(SYNC_MAX_BLOB_CHARS + 1), baseVersion: 1 } });
  assert.equal(tooBig.status, 413);
  assert.match((tooBig.json as { error: string }).error, /too big to sync.*1\.5 MB.*safe on this device/);
  // The refused write changed nothing.
  assert.equal(((await sync("GET")).json as { version: number }).version, 1);

  // No expiry: still there long after the audio-room limit.
  now += ROOM_TTL_SECONDS * 2 * 1000;
  assert.equal(((await sync("GET")).json as { version: number }).version, 1);

  // Wrong token can't write or stop it.
  assert.equal((await sync("PUT", { authorization: `Bearer ${other.writeToken}`, json: { blob: "x", baseVersion: 1 } })).status, 403);
  assert.equal((await sync("DELETE", { authorization: `Bearer ${other.writeToken}` })).status, 404);
  assert.equal((await sync("DELETE")).status, 204);
  assert.equal((await sync("PUT", { json: { blob: "x", baseVersion: 1 } })).status, 410);
});

// Runs the same checks against a real Redis when REDIS_TEST_URL is set (the memory store stands in otherwise).
test("live server: real Redis store", { skip: !process.env.REDIS_TEST_URL }, async () => {
  const { redisUrlStore } = await import("../src/lib/liveServer.ts");
  const store = redisUrlStore(process.env.REDIS_TEST_URL!);
  const k = liveKeys(newLiveKey());
  const r = (method: string, extra: Partial<LiveRequest> & { json?: unknown } = {}) =>
    req(method, { room: k.room, authorization: `Bearer ${k.writeToken}`, ...extra });
  assert.deepEqual(await handleLive(store, r("GET")), { status: 200, json: { version: 0 } });
  assert.deepEqual(await handleLive(store, r("PUT", { json: { blob: "abc", baseVersion: 0 } })), { status: 200, json: { version: 1 } });
  assert.deepEqual(await handleLive(store, r("GET")), { status: 200, json: { version: 1, blob: "abc" } });
  assert.equal((await handleLive(store, r("GET", { have: "1" }))).status, 304);
  assert.equal((await handleLive(store, r("PUT", { json: { blob: "def", baseVersion: 1 } }))).status, 200);
  assert.equal((await handleLive(store, r("PUT", { json: { blob: "ghi", baseVersion: 1 } }))).status, 409);
  // Rooms expire after 90 days without a change.
  const { createClient } = await import("redis");
  const c = createClient({ url: process.env.REDIS_TEST_URL });
  await c.connect();
  const ttl = await c.ttl(`live:${k.room}`);
  assert.ok(ttl > ROOM_TTL_SECONDS - 10 && ttl <= ROOM_TTL_SECONDS, `ttl ${ttl}`);
  // Journal sync rooms have no expiry at all.
  const sk = liveKeys(newLiveKey());
  const sr = (method: string, extra: Partial<LiveRequest> & { json?: unknown } = {}) => req(method, { room: sk.room, authorization: `Bearer ${sk.writeToken}`, ...extra });
  assert.equal((await handleLive(store, sr("PUT", { json: { blob: "abc", baseVersion: 0 } }), SYNC_LIMITS)).status, 200);
  assert.equal(await c.ttl(`live:${sk.room}`), -1);
  assert.equal((await handleLive(store, sr("DELETE"), SYNC_LIMITS)).status, 204);
  await c.quit();
  assert.equal((await handleLive(store, r("PUT", { authorization: `Bearer ${other.writeToken}`, json: { blob: "x", baseVersion: 2 } }))).status, 403);
  assert.equal((await handleLive(store, r("DELETE", { authorization: `Bearer ${other.writeToken}` }))).status, 404);
  assert.equal((await handleLive(store, r("DELETE"))).status, 204);
  assert.equal((await handleLive(store, r("PUT", { json: { blob: "x", baseVersion: 2 } }))).status, 410);
  await store.close!();
});

// The calls picture sync needs. The same checks run on both stores.
async function checkPictureCalls(store: ReturnType<typeof memoryStore>) {
  const k = liveKeys(newLiveKey());
  assert.equal(await store.tokenHash(k.room), null);
  assert.equal(await store.addBytes(k.room, 0), 0);
  await store.put(k.room, "hash", 0, "abc", null);
  assert.equal(await store.tokenHash(k.room), "hash");
  assert.equal(await store.addBytes(k.room, 10), 10);
  assert.equal(await store.addBytes(k.room, -4), 6);
  assert.equal(await store.addBytes(k.room, 0), 6);
  await store.clearBytes(k.room);
  assert.equal(await store.addBytes(k.room, 0), 0);
  await store.clearBytes(k.room);
  // A rollback that lands after the count was cleared can't leave it below zero.
  assert.equal(await store.addBytes(k.room, -5), 0);
  assert.equal(await store.addBytes(k.room, 3), 3);
  await store.clearBytes(k.room);
  // What a room gives up comes off the site total too, and never more than it holds. Other runs share the total, so compare.
  const before = await store.getBytes(TOTAL_BYTES_KEY);
  const count = async (n: number) => {
    await store.addBytes(k.room, n);
    await store.addBytes(TOTAL_BYTES_KEY, n);
  };
  await count(10);
  await store.releaseBytes(k.room, 4);
  assert.equal(await store.getBytes(k.room), 6);
  assert.equal(await store.getBytes(TOTAL_BYTES_KEY), before + 6);
  await store.releaseBytes(k.room, 100);
  assert.equal(await store.getBytes(k.room), 0);
  assert.equal(await store.getBytes(TOTAL_BYTES_KEY), before);
  await count(5);
  await store.clearBytes(k.room);
  await store.clearBytes(k.room);
  assert.equal(await store.getBytes(TOTAL_BYTES_KEY), before);
  await store.delete(k.room, "hash");
}

test("memory store: token hash and picture byte count", async () => {
  await checkPictureCalls(memoryStore());
});

test("sync server: Redis token hash and picture byte count", { skip: !process.env.REDIS_TEST_URL }, async () => {
  const { redisUrlStore } = await import("../src/lib/liveServer.ts");
  const store = redisUrlStore(process.env.REDIS_TEST_URL!, "sync");
  await checkPictureCalls(store);
  await store.close!();
});

// ---- Storage limits ----

/** A request against a brand new room, as a stranger filling storage would make it. */
function room(address = "maker") {
  const k = liveKeys(newLiveKey());
  return (method: string, extra: Partial<LiveRequest> & { json?: unknown } = {}) =>
    req(method, { room: k.room, authorization: `Bearer ${k.writeToken}`, address, ...extra });
}
const create = { json: { blob: "abc", baseVersion: 0 } };
const update = { json: { blob: "def", baseVersion: 1 } };

test("new rooms: each address gets a few a day, existing rooms keep working", async () => {
  let now = 0;
  const store = memoryStore(() => now);
  // No ceiling here, so only the daily rule is being tested.
  const put = (r: ReturnType<typeof room>, extra: typeof create) => handleLive(store, r("PUT", extra), { ...SYNC_LIMITS, maxRooms: undefined });
  const first = room();
  assert.equal((await put(first, create)).status, 200);
  for (let i = 1; i < SYNC_LIMITS.newPerDay!; i++) assert.equal((await put(room(), create)).status, 200);
  assert.deepEqual(await put(room(), create), { status: 429, json: { error: SYNC_LIMITS.messages.tooManyNew } });
  assert.equal((await put(first, update)).status, 200);
  assert.equal((await put(room("someone else"), create)).status, 200);
  now += 24 * 60 * 60 * 1000;
  assert.equal((await put(room(), create)).status, 200);
});

test("room ceiling: full refuses new rooms only, and stopping one frees its place", async () => {
  const store = memoryStore();
  const put = (r: ReturnType<typeof room>, extra: typeof create) => handleLive(store, r("PUT", extra), SYNC_LIMITS);
  const rooms = Array.from({ length: SYNC_LIMITS.maxRooms! }, (_, i) => room(`a${i}`));
  for (const r of rooms) assert.equal((await put(r, create)).status, 200);
  assert.deepEqual(await put(room("late"), create), { status: 507, json: { error: SYNC_LIMITS.messages.full } });
  assert.equal((await put(rooms[0], update)).status, 200);
  // A link stopped elsewhere still says so, not "full".
  assert.equal((await put(room("gone"), update)).status, 410);
  assert.equal((await handleLive(store, rooms[0]("DELETE"), SYNC_LIMITS)).status, 204);
  assert.equal((await put(room("late"), create)).status, 200);
});

test("room ceiling: an expired live room frees its place", async () => {
  let now = 0;
  const store = memoryStore(() => now);
  const put = (address: string) => handleLive(store, room(address)("PUT", create));
  for (let i = 0; i < LIVE_LIMITS.maxRooms!; i++) assert.equal((await put(`a${i}`)).status, 200);
  assert.equal((await put("late")).status, 507);
  now += ROOM_TTL_SECONDS * 1000;
  assert.equal((await put("late")).status, 200);
});

test("creation limits are dropped for the memory store the browser tests use", () => {
  assert.equal(limitsFor({ LIVE_STORE: "memory" }, SYNC_LIMITS).maxRooms, undefined);
  assert.equal(limitsFor({ LIVE_STORE: "memory" }, SYNC_LIMITS).newPerDay, undefined);
  assert.equal(limitsFor({ NODE_ENV: "production" }, SYNC_LIMITS), SYNC_LIMITS);
});

test("storage limits: real Redis store", { skip: !process.env.REDIS_TEST_URL }, async () => {
  const { redisUrlStore } = await import("../src/lib/liveServer.ts");
  const { createClient } = await import("redis");
  const c = createClient({ url: process.env.REDIS_TEST_URL });
  await c.connect();
  const prefix = `cap${Date.now()}`;
  const store = redisUrlStore(process.env.REDIS_TEST_URL!, prefix);
  const limits = { ...SYNC_LIMITS, maxRooms: 2, newPerDay: 3 };
  const put = (r: ReturnType<typeof room>, extra: typeof create) => handleLive(store, r("PUT", extra), limits);
  const [a, b] = [room(`${prefix}a`), room(`${prefix}a`)];
  assert.equal((await put(a, create)).status, 200);
  assert.equal((await put(b, create)).status, 200);
  assert.equal((await put(room(`${prefix}b`), create)).status, 507);
  assert.equal((await put(a, update)).status, 200);
  assert.equal((await handleLive(store, a("DELETE"), limits)).status, 204);
  assert.equal((await put(room(`${prefix}a`), create)).status, 200);
  assert.equal((await put(room(`${prefix}a`), create)).status, 429);
  await c.del(`${prefix}:rooms`);
  await c.quit();
  await store.close!();
});

test("new rooms: being refused because it's full doesn't use up the day's allowance", async () => {
  const store = memoryStore();
  const put = (r: ReturnType<typeof room>) => handleLive(store, r("PUT", create), SYNC_LIMITS);
  const rooms = Array.from({ length: SYNC_LIMITS.maxRooms! }, (_, i) => room(`a${i}`));
  for (const r of rooms) await put(r);
  const late = room("late");
  // The app retries every 5 seconds.
  for (let i = 0; i < 20; i++) assert.equal((await put(late)).status, 507);
  await handleLive(store, rooms[0]("DELETE"), SYNC_LIMITS);
  assert.equal((await put(late)).status, 200);
});

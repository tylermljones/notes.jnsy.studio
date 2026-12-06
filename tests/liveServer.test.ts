import { test } from "node:test";
import assert from "node:assert/strict";
import { handleLive, MAX_BLOB_CHARS, memoryStore, RATE_LIMIT_PER_MINUTE, ROOM_TTL_SECONDS, type LiveRequest } from "../src/lib/liveServer.ts";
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
  await c.quit();
  assert.equal((await handleLive(store, r("PUT", { authorization: `Bearer ${other.writeToken}`, json: { blob: "x", baseVersion: 2 } }))).status, 403);
  assert.equal((await handleLive(store, r("DELETE", { authorization: `Bearer ${other.writeToken}` }))).status, 404);
  assert.equal((await handleLive(store, r("DELETE"))).status, 204);
  assert.equal((await handleLive(store, r("PUT", { json: { blob: "x", baseVersion: 2 } }))).status, 410);
  await store.close!();
});

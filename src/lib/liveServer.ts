// The live link server: stores one encrypted blob per room. It can't read notes; it only checks
// that writers hold the room's write token and that they built on the latest version.
// The logic is here, free of Next and Redis, so tests can run it against the memory store.

import { sha256 } from "@noble/hashes/sha2.js";

export const MAX_BLOB_CHARS = 256 * 1024;
/** Rooms nobody has written to for this long are dropped. */
export const ROOM_TTL_SECONDS = 90 * 24 * 60 * 60;
/** A journal library is text only, so it gets more room than an audio session. */
export const SYNC_MAX_BLOB_CHARS = 2 * 1024 * 1024;

/** What differs between kinds of room: how big a blob may be, how long it lives, and what we say when it's refused. */
export type RoomLimits = {
  maxBlobChars: number;
  /** null = never expires (journal sync lasts until the user stops it). */
  ttlSeconds: number | null;
  /** Most rooms of this kind at once. Stops a stranger filling the store; rooms that exist keep working. */
  maxRooms?: number;
  /** Most new rooms one address may make in a day. */
  newPerDay?: number;
  messages: { notSetUp: string; tooBig: string; forbidden: string; ended: string; changed: string; nothingToStop: string; tooManyNew: string; full: string };
};

export const LIVE_LIMITS: RoomLimits = {
  maxBlobChars: MAX_BLOB_CHARS,
  ttlSeconds: ROOM_TTL_SECONDS,
  // With the size caps, both kinds of room together come to about 21 MB, under the smallest free Redis (30 MB).
  maxRooms: 20,
  newPerDay: 5,
  messages: {
    tooManyNew: "Too many new live links from this connection today. Try again tomorrow.",
    full: "There's no room for new live links right now. Links you already have still work.",
    notSetUp: "Live links aren't set up on this server yet.",
    tooBig: "Too many notes for one live link.",
    forbidden: "That link can't change these notes.",
    ended: "This live link has ended.",
    changed: "Notes changed elsewhere.",
    nothingToStop: "Nothing to stop.",
  },
};

export const SYNC_LIMITS: RoomLimits = {
  maxBlobChars: SYNC_MAX_BLOB_CHARS,
  ttlSeconds: null,
  maxRooms: 6,
  newPerDay: 5,
  messages: {
    tooManyNew: "Too many new sync links from this connection today. Try again tomorrow. Your journals are safe on this device.",
    full: "There's no room to set up new journal sync right now. Your journals are safe on this device.",
    notSetUp: "Journal sync isn't set up on this server yet.",
    tooBig: "Your journals are too big to sync (the limit is about 1.5 MB of text). Nothing was lost; your journals are still safe on this device.",
    forbidden: "That link can't change these journals.",
    ended: "Sync for these journals has been stopped.",
    changed: "Journals changed elsewhere.",
    nothingToStop: "Nothing to stop.",
  },
};
/** The browser tests use the memory store and make far more rooms than a person would, so it has no creation limits. */
export function limitsFor(env: Record<string, string | undefined>, limits: RoomLimits): RoomLimits {
  return env.LIVE_STORE === "memory" ? { ...limits, maxRooms: undefined, newPerDay: undefined } : limits;
}

/** Requests per minute per address. Polling every 5 s uses 12. */
export const RATE_LIMIT_PER_MINUTE = 120;

export type Room = { version: number; blob: string; tokenHash: string };

export type PutResult = { ok: true; version: number } | { ok: false; reason: "stale" | "forbidden" | "full" | "tooMany"; version?: number };

/** Limits checked only when a put would create a room. Refused attempts don't count towards the day. */
export type NewRoomCaps = { maxRooms?: number; newPerDay?: number; address: string };

/** Where the site-wide picture total is counted. Room names are 22 characters, so this can't be one. */
export const TOTAL_BYTES_KEY = "all";

export interface LiveStore {
  get(room: string): Promise<Room | null>;
  /** Write if the room is at `baseVersion` (0 = doesn't exist yet) and the token hash matches. */
  put(room: string, tokenHash: string, baseVersion: number, blob: string, ttlSeconds: number | null, caps?: NewRoomCaps): Promise<PutResult>;
  delete(room: string, tokenHash: string): Promise<boolean>;
  /** Count a request from this address; returns the count in the current minute. */
  hit(address: string): Promise<number>;
  /** The room's token hash (null = no such room), without reading its blob. */
  tokenHash(room: string): Promise<string | null>;
  /** Add to the running total of the room's picture bytes and return it. `n` may be 0 or negative; the total stops at 0. */
  addBytes(room: string, n: number): Promise<number>;
  /** The room's picture bytes, without writing anything. */
  getBytes(room: string): Promise<number>;
  /** Take up to `n` off the room, and the same amount off the site total, in one step. */
  releaseBytes(room: string, n: number): Promise<void>;
  /** Forget the room's count and take it off the site total, in one step. */
  clearBytes(room: string): Promise<void>;
  /** Close any connection (tests). */
  close?(): Promise<void>;
}

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
export const hashToken = (token: string) => hex(sha256(new TextEncoder().encode(token)));

// ---- Memory store, for tests and local development ----

export function memoryStore(now = () => Date.now()): LiveStore {
  const rooms = new Map<string, Room & { expires: number }>();
  const hits = new Map<string, { minute: number; count: number }>();
  const bytes = new Map<string, number>();
  const days = new Map<string, number>();
  const live = (room: string) => {
    const r = rooms.get(room);
    if (r && r.expires <= now()) rooms.delete(room);
    return rooms.get(room) ?? null;
  };
  // No awaits inside, so each of these is one step.
  const take = (room: string, n: number) => {
    const taken = Math.min(n, bytes.get(room) ?? 0);
    if (taken <= 0) return;
    bytes.set(room, bytes.get(room)! - taken);
    bytes.set(TOTAL_BYTES_KEY, Math.max(0, (bytes.get(TOTAL_BYTES_KEY) ?? 0) - taken));
  };
  return {
    async get(room) {
      const r = live(room);
      return r && { version: r.version, blob: r.blob, tokenHash: r.tokenHash };
    },
    async put(room, tokenHash, baseVersion, blob, ttl, caps) {
      const r = live(room);
      if (r && r.tokenHash !== tokenHash) return { ok: false, reason: "forbidden" };
      const version = r?.version ?? 0;
      if (version !== baseVersion) return { ok: false, reason: "stale", version };
      if (!r && caps) {
        const day = `${caps.address}:${Math.floor(now() / 86_400_000)}`;
        const made = days.get(day) ?? 0;
        if (caps.newPerDay !== undefined && made >= caps.newPerDay) return { ok: false, reason: "tooMany" };
        if (caps.maxRooms !== undefined && [...rooms.keys()].filter(live).length >= caps.maxRooms) return { ok: false, reason: "full" };
        days.set(day, made + 1);
      }
      rooms.set(room, { version: version + 1, blob, tokenHash, expires: ttl === null ? Infinity : now() + ttl * 1000 });
      return { ok: true, version: version + 1 };
    },
    async delete(room, tokenHash) {
      const r = live(room);
      if (!r || r.tokenHash !== tokenHash) return false;
      rooms.delete(room);
      return true;
    },
    async hit(address) {
      const minute = Math.floor(now() / 60_000);
      const h = hits.get(address);
      const count = h && h.minute === minute ? h.count + 1 : 1;
      hits.set(address, { minute, count });
      return count;
    },
    async tokenHash(room) {
      return live(room)?.tokenHash ?? null;
    },
    async addBytes(room, n) {
      const total = Math.max(0, (bytes.get(room) ?? 0) + n);
      bytes.set(room, total);
      return total;
    },
    async getBytes(room) {
      return bytes.get(room) ?? 0;
    },
    async releaseBytes(room, n) {
      take(room, n);
    },
    async clearBytes(room) {
      take(room, Infinity);
      bytes.delete(room);
    },
  };
}

// ---- Redis ----

// Compare-and-set in one step, so two writers can't both win.
// KEYS[2] lists the rooms of this kind, scored by when each expires, and KEYS[3] counts this address's new rooms
// today, so both limits are checked in the same step. Rooms made before there was a ceiling aren't listed until
// they're next written.
const PUT_SCRIPT = `
local w = redis.call('HGET', KEYS[1], 'w')
if w and w ~= ARGV[1] then return {-1, 0} end
local v = tonumber(redis.call('HGET', KEYS[1], 'v') or '0')
if v ~= tonumber(ARGV[2]) then return {0, v} end
local max = tonumber(ARGV[5])
local perDay = tonumber(ARGV[8])
if not w then
  if perDay > 0 and tonumber(redis.call('GET', KEYS[3]) or '0') >= perDay then return {-3, 0} end
  if max > 0 then
    redis.call('ZREMRANGEBYSCORE', KEYS[2], '-inf', ARGV[7])
    if redis.call('ZCARD', KEYS[2]) >= max then return {-2, 0} end
  end
  if perDay > 0 then
    redis.call('INCR', KEYS[3])
    redis.call('EXPIRE', KEYS[3], 172800)
  end
end
redis.call('HSET', KEYS[1], 'v', v + 1, 'w', ARGV[1], 'b', ARGV[3])
local ttl = tonumber(ARGV[4])
if ttl > 0 then redis.call('EXPIRE', KEYS[1], ttl) else redis.call('PERSIST', KEYS[1]) end
redis.call('ZADD', KEYS[2], ttl > 0 and tonumber(ARGV[7]) + ttl or '+inf', ARGV[6])
return {1, v + 1}`;

const DELETE_SCRIPT = `
if redis.call('HGET', KEYS[1], 'w') == ARGV[1] then
  redis.call('ZREM', KEYS[2], ARGV[2])
  return redis.call('DEL', KEYS[1])
end
return 0`;

// Add and floor at 0 in one step: a rollback can land after the count was cleared.
const ADD_SCRIPT = `
local t = redis.call('INCRBY', KEYS[1], ARGV[1])
if t < 0 then redis.call('SET', KEYS[1], 0) return 0 end
return t`;

// KEYS[1] is a room's picture count, KEYS[2] the site total. Only what the room still holds comes off the total.
const RELEASE_SCRIPT = `
local held = tonumber(redis.call('GET', KEYS[1]) or '0')
local taken = held
if ARGV[1] ~= 'all' then taken = math.min(held, tonumber(ARGV[1])) end
if taken > 0 then
  if redis.call('DECRBY', KEYS[2], taken) < 0 then redis.call('SET', KEYS[2], 0) end
end
if ARGV[1] == 'all' then redis.call('DEL', KEYS[1]) elseif taken > 0 then redis.call('DECRBY', KEYS[1], taken) end
return taken`;

type Call = (command: string[]) => Promise<unknown>;

/** The same commands work over Upstash's REST API and a plain Redis connection. */
// The prefix keeps audio rooms and journal rooms apart, so one route can never touch (or change the expiry of) the other's.
function redisStore(call: Call, prefix: string): LiveStore {
  const key = (room: string) => `${prefix}:${room}`;
  // Room names are 22 characters, so this can't be one.
  const index = `${prefix}:rooms`;
  return {
    async get(room) {
      const r = (await call(["HMGET", key(room), "v", "b", "w"])) as (string | null)[];
      if (!r || r[0] === null) return null;
      return { version: Number(r[0]), blob: r[1] ?? "", tokenHash: r[2] ?? "" };
    },
    async put(room, tokenHash, baseVersion, blob, ttl, caps) {
      const seconds = Math.floor(Date.now() / 1000);
      const day = `new:${prefix}:${caps?.address ?? ""}:${Math.floor(seconds / 86_400)}`;
      const args = [tokenHash, String(baseVersion), blob, String(ttl ?? 0), String(caps?.maxRooms ?? 0), room, String(seconds), String(caps?.newPerDay ?? 0)];
      const [status, version] = ((await call(["EVAL", PUT_SCRIPT, "3", key(room), index, day, ...args])) as unknown[]).map(Number);
      if (status === 1) return { ok: true, version };
      if (status === -2) return { ok: false, reason: "full" };
      if (status === -3) return { ok: false, reason: "tooMany" };
      return status === -1 ? { ok: false, reason: "forbidden" } : { ok: false, reason: "stale", version };
    },
    async delete(room, tokenHash) {
      return Number(await call(["EVAL", DELETE_SCRIPT, "2", key(room), index, tokenHash, room])) === 1;
    },
    async hit(address) {
      const k = `rate:${address}:${Math.floor(Date.now() / 60_000)}`;
      const count = Number(await call(["INCR", k]));
      if (count === 1) await call(["EXPIRE", k, "120"]);
      return count;
    },
    async tokenHash(room) {
      return (await call(["HGET", key(room), "w"])) as string | null;
    },
    async addBytes(room, n) {
      return Number(await call(["EVAL", ADD_SCRIPT, "1", `${prefix}:bytes:${room}`, String(n)]));
    },
    async getBytes(room) {
      return Number(await call(["GET", `${prefix}:bytes:${room}`]));
    },
    async releaseBytes(room, n) {
      await call(["EVAL", RELEASE_SCRIPT, "2", `${prefix}:bytes:${room}`, `${prefix}:bytes:${TOTAL_BYTES_KEY}`, String(n)]);
    },
    async clearBytes(room) {
      await call(["EVAL", RELEASE_SCRIPT, "2", `${prefix}:bytes:${room}`, `${prefix}:bytes:${TOTAL_BYTES_KEY}`, "all"]);
    },
  };
}

/** Upstash Redis over its REST API. */
export function upstashStore(url: string, token: string, prefix = "live"): LiveStore {
  return redisStore(async (command) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(command),
      cache: "no-store",
    });
    const body = (await res.json()) as { result?: unknown; error?: string };
    if (!res.ok || body.error) throw new Error(`store: ${body.error ?? res.status}`);
    return body.result;
  }, prefix);
}

/** Any Redis by URL (what Vercel's Redis Cloud integration provides). One connection, reused while the server is warm. */
export function redisUrlStore(url: string, prefix = "live"): LiveStore {
  let client: Promise<{ sendCommand: (args: string[]) => Promise<unknown> }> | null = null;
  const connect = () =>
    (client ??= import("redis").then(async ({ createClient }) => {
      const c = createClient({ url });
      // Without a listener a dropped connection would crash the server; it reconnects by itself.
      c.on("error", () => undefined);
      await c.connect();
      return c;
    }).catch((e) => {
      client = null;
      throw e;
    }));
  const store = redisStore(async (command) => (await connect()).sendCommand(command), prefix);
  store.close = async () => {
    const c = client && (await client);
    client = null;
    await (c as unknown as { quit?: () => Promise<unknown> })?.quit?.();
  };
  return store;
}

/** The store for this deployment: Upstash or Redis if configured, else memory outside production. */
export function storeFromEnv(env: Record<string, string | undefined>, prefix = "live"): LiveStore | null {
  const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  if (env.LIVE_STORE !== "memory" && url && token) return upstashStore(url, token, prefix);
  if (env.LIVE_STORE !== "memory" && env.REDIS_URL) return redisUrlStore(env.REDIS_URL, prefix);
  if (env.LIVE_STORE === "memory" || env.NODE_ENV !== "production") return sharedMemoryStore(prefix);
  return null;
}

// Each route is bundled on its own, so without this the sync and picture routes wouldn't see the same rooms.
function sharedMemoryStore(prefix: string): LiveStore {
  const shared = globalThis as { memoryRooms?: Map<string, LiveStore> };
  const stores = (shared.memoryRooms ??= new Map());
  let store = stores.get(prefix);
  if (!store) stores.set(prefix, (store = memoryStore()));
  return store;
}

// ---- Requests ----

export type LiveRequest = {
  method: string;
  room: string;
  /** The `v` query value: the version the client already has. */
  have: string | null;
  authorization: string | null;
  body: () => Promise<unknown>;
  address: string;
};

export type LiveResponse = { status: number; json?: unknown };

const ROOM_RE = /^[A-Za-z0-9_-]{22}$/;

export async function handleLive(
  store: LiveStore | null,
  req: LiveRequest,
  limits: RoomLimits = LIVE_LIMITS,
  /** Runs before a DELETE, once the request is within the rate limit. An answer refuses it and keeps the room. */
  beforeDelete?: () => Promise<LiveResponse | null>,
): Promise<LiveResponse> {
  if (!store) return { status: 503, json: { error: limits.messages.notSetUp } };
  if (!ROOM_RE.test(req.room)) return { status: 404, json: { error: "No such room." } };
  if ((await store.hit(req.address)) > RATE_LIMIT_PER_MINUTE) return { status: 429, json: { error: "Too many requests. Wait a minute." } };

  if (req.method === "GET") {
    const room = await store.get(req.room);
    // Not an error status: a new link checks before its first save, and a stopped one is a normal state.
    if (!room) return { status: 200, json: { version: 0 } };
    if (req.have !== null && Number(req.have) === room.version) return { status: 304 };
    return { status: 200, json: { version: room.version, blob: room.blob } };
  }

  const token = req.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  if (!token) return { status: 401, json: { error: "Missing write token." } };
  const tokenHash = hashToken(token);

  if (req.method === "PUT") {
    let body: unknown;
    try {
      body = await req.body();
    } catch {
      return { status: 400, json: { error: "Bad request." } };
    }
    const { blob, baseVersion } = (body ?? {}) as { blob?: unknown; baseVersion?: unknown };
    if (typeof blob !== "string" || !/^[A-Za-z0-9_-]+$/.test(blob) || typeof baseVersion !== "number" || !Number.isInteger(baseVersion) || baseVersion < 0)
      return { status: 400, json: { error: "Bad request." } };
    if (blob.length > limits.maxBlobChars) return { status: 413, json: { error: limits.messages.tooBig } };
    const caps = { maxRooms: limits.maxRooms, newPerDay: limits.newPerDay, address: req.address };
    const r = await store.put(req.room, tokenHash, baseVersion, blob, limits.ttlSeconds, caps);
    if (r.ok) return { status: 200, json: { version: r.version } };
    if (r.reason === "tooMany") return { status: 429, json: { error: limits.messages.tooManyNew } };
    if (r.reason === "full") return { status: 507, json: { error: limits.messages.full } };
    if (r.reason === "forbidden") return { status: 403, json: { error: limits.messages.forbidden } };
    // Someone else wrote first, or the room ended (version 0) while this client was away.
    if (r.version === 0 && baseVersion > 0) return { status: 410, json: { error: limits.messages.ended } };
    return { status: 409, json: { error: limits.messages.changed, version: r.version } };
  }

  if (req.method === "DELETE") {
    const refused = await beforeDelete?.();
    if (refused) return refused;
    return (await store.delete(req.room, tokenHash)) ? { status: 204 } : { status: 404, json: { error: limits.messages.nothingToStop } };
  }

  return { status: 405, json: { error: "Method not allowed." } };
}

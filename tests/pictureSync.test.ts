import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { decryptPicture, encryptPicture, newSyncKey, pictureId, syncKeys } from "../src/lib/live.ts";
import { createUploader, fetchPicture, onPictureProblem, pictureProblem, type PicturePorts } from "../src/lib/pictureSync.ts";
import { syncedSlot, type PictureRef } from "../src/lib/pictures.ts";

const ref = (slot: string, over: Partial<PictureRef> = {}): PictureRef => ({ journalId: "j1", slot, version: "", elsewhere: false, ...over });
const text = (s: string) => new Blob([s], { type: "image/png" });

/** A device and a server, both in memory. `answers` are the statuses the next requests get. */
function fake(refs: PictureRef[] = []) {
  const files = new Map<string, Blob>();
  const stored = new Map<string, Uint8Array>();
  const sent = new Set<string>();
  const log: { method: string; url: string; auth: string | null }[] = [];
  const shrunk: string[] = [];
  const state = { now: 1_000_000, answers: [] as (number | "net")[], unreadable: new Set<string>() };
  for (const r of refs) if (!r.elsewhere) files.set(`${r.journalId}/${r.slot}`, text(`plain ${r.slot}`));
  const ports: PicturePorts = {
    refs: async () => refs,
    get: async (journalId, slot) => files.get(`${journalId}/${slot}`) ?? null,
    put: async (journalId, slot, blob) => void files.set(`${journalId}/${slot}`, blob),
    shrink: async (blob) => {
      const s = await blob.text();
      shrunk.push(s);
      return state.unreadable.has(s) ? null : new Blob([`small ${s}`], { type: "image/jpeg" });
    },
    done: { has: (id) => sent.has(id), add: (id) => void sent.add(id) },
    fetch: (async (url: string, init: RequestInit = {}) => {
      const method = init.method ?? "GET";
      log.push({ method, url, auth: new Headers(init.headers).get("authorization") });
      // Let an overlapping call run while this one is in flight.
      await new Promise((r) => setTimeout(r, 1));
      const answer = state.answers.shift();
      if (answer === "net") throw new TypeError("fetch failed");
      if (answer !== undefined) return new Response(null, { status: answer });
      const id = url.split("/").pop()!;
      if (method === "PUT") {
        stored.set(id, new Uint8Array(init.body as Uint8Array));
        return new Response(null, { status: 204 });
      }
      const found = stored.get(id);
      return found ? new Response(found.slice()) : new Response(null, { status: 404 });
    }) as unknown as typeof fetch,
    now: () => state.now,
  };
  const puts = () => log.filter((l) => l.method === "PUT").length;
  const gets = () => log.filter((l) => l.method === "GET").length;
  return { ports, files, stored, sent, log, shrunk, state, puts, gets };
}

test("uploads only originals, encrypted", async () => {
  const key = newSyncKey();
  const keys = syncKeys(key);
  const f = fake([ref("taste/a"), ref("taste/b", { elsewhere: true })]);
  await createUploader(f.ports)(key);
  const id = pictureId(keys, ref("taste/a"));
  assert.deepEqual([...f.stored.keys()], [id]);
  assert.equal(f.log[0].url, `/api/sync/${keys.room}/picture/${id}`);
  assert.equal(f.log[0].auth, `Bearer ${keys.writeToken}`);
  const sealed = f.stored.get(id)!;
  assert.ok(!Buffer.from(sealed).includes("plain"));
  assert.equal(Buffer.from(decryptPicture(sealed, keys, id)).toString(), "small plain taste/a");
  assert.ok(f.sent.has(id));
  // The original is untouched.
  assert.equal(await f.files.get("j1/taste/a")!.text(), "plain taste/a");
});

test("a second run sends nothing", async () => {
  const key = newSyncKey();
  const f = fake([ref("taste/a"), ref("taste/b")]);
  const upload = createUploader(f.ports);
  await upload(key);
  await upload(key);
  assert.equal(f.puts(), 2);
  assert.equal(f.shrunk.length, 2);
});

test("an unreadable picture is tried once and the rest still go", async () => {
  const key = newSyncKey();
  const f = fake([ref("taste/heic"), ref("taste/b")]);
  f.state.unreadable.add("plain taste/heic");
  const upload = createUploader(f.ports);
  await upload(key);
  await upload(key);
  assert.equal(f.puts(), 1);
  assert.equal(f.shrunk.filter((s) => s.includes("heic")).length, 1);
});

test("a missing original is left for next time", async () => {
  const key = newSyncKey();
  const f = fake([ref("taste/a"), ref("taste/b")]);
  f.files.delete("j1/taste/a");
  const upload = createUploader(f.ports);
  await upload(key);
  assert.equal(f.puts(), 1);
  f.files.set("j1/taste/a", text("plain taste/a"));
  await upload(key);
  assert.equal(f.puts(), 2);
});

test("429 stops the run and nothing is sent for 60 seconds", async () => {
  const key = newSyncKey();
  const f = fake([ref("taste/a"), ref("taste/b")]);
  const upload = createUploader(f.ports);
  f.state.answers = [429];
  await upload(key);
  assert.equal(f.puts(), 1);
  assert.equal(f.sent.size, 0);
  f.state.now += 59_999;
  await upload(key);
  assert.equal(f.puts(), 1);
  f.state.now += 2;
  await upload(key);
  assert.equal(f.puts(), 3);
  assert.equal(f.sent.size, 2);
});

test("503 and 507 set the problem, wait 5 minutes, and the picture is sent later", async () => {
  for (const status of [503, 507]) {
    const key = newSyncKey();
    const f = fake([ref("taste/a"), ref("taste/b")]);
    const upload = createUploader(f.ports);
    let told = 0;
    const off = onPictureProblem(() => told++);
    f.state.answers = [status];
    await upload(key);
    assert.equal(pictureProblem(), "Pictures can't sync right now.");
    assert.equal(f.puts(), 1);
    assert.equal(f.sent.size, 0);
    f.state.now += 299_999;
    await upload(key);
    assert.equal(f.puts(), 1);
    f.state.now += 2;
    await upload(key);
    off();
    assert.equal(pictureProblem(), null);
    assert.equal(f.sent.size, 2);
    assert.equal(told, 2);
  }
});

test("413 is not sent again; other failures and network errors are", async () => {
  const key = newSyncKey();
  const f = fake([ref("taste/a")]);
  const upload = createUploader(f.ports);
  for (const answer of [500, 404, "net"] as const) {
    f.state.answers = [answer];
    await upload(key);
    assert.equal(f.sent.size, 0, String(answer));
    assert.equal(pictureProblem(), null);
  }
  f.state.answers = [413];
  await upload(key);
  await upload(key);
  assert.equal(f.puts(), 4);
  assert.equal(f.sent.size, 1);
});

test("a new sync key starts without the old key's wait or problem", async () => {
  const f = fake([ref("taste/a")]);
  const upload = createUploader(f.ports);
  f.state.answers = [507];
  await upload(newSyncKey());
  await upload(newSyncKey());
  assert.equal(pictureProblem(), null);
  assert.equal(f.sent.size, 1);
});

test("the uploader never throws", async () => {
  const f = fake([ref("taste/a")]);
  f.ports.refs = async () => {
    throw new Error("storage blocked");
  };
  await createUploader(f.ports)(newSyncKey());
  await createUploader(f.ports)("not a key");
});

test("overlapping calls upload each picture once", async () => {
  const key = newSyncKey();
  const f = fake([ref("taste/a"), ref("taste/b")]);
  const upload = createUploader(f.ports);
  await Promise.all([upload(key), upload(key)]);
  assert.equal(f.puts(), 2);
});

/** Put a picture on the fake server, as the other device would. */
function onServer(f: ReturnType<typeof fake>, key: string, r: PictureRef, content: string) {
  const keys = syncKeys(key);
  const id = pictureId(keys, r);
  f.stored.set(id, encryptPicture(new TextEncoder().encode(content), keys, id));
}

test("fetchPicture downloads once, then uses the cache, even with sync off", async () => {
  const key = newSyncKey();
  const f = fake();
  const r = ref("final", { version: "1", elsewhere: true });
  onServer(f, key, r, "first");
  const got = await fetchPicture(key, r, f.ports);
  assert.equal(got?.type, "image/jpeg");
  assert.equal(await got!.text(), "first");
  assert.equal(await (await fetchPicture(key, r, f.ports))!.text(), "first");
  assert.equal(f.gets(), 1);
  assert.deepEqual([...f.files.keys()], [`j1/${syncedSlot("final", "1")}`]);
  assert.equal(await (await fetchPicture(null, r, f.ports))!.text(), "first");

  // A replaced final is a new picture.
  const next = { ...r, version: "2" };
  onServer(f, key, next, "second");
  assert.equal(await (await fetchPicture(key, next, f.ports))!.text(), "second");
  assert.equal(f.gets(), 2);
});

test("fetchPicture gives null on 404, errors or no key, and caches nothing", async () => {
  const key = newSyncKey();
  const f = fake();
  const r = ref("taste/a", { elsewhere: true });
  assert.equal(await fetchPicture(key, r, f.ports), null);
  assert.equal(await fetchPicture(null, r, f.ports), null);
  f.state.answers = ["net"];
  assert.equal(await fetchPicture(key, r, f.ports), null);
  // Something that won't decrypt.
  f.stored.set(pictureId(syncKeys(key), r), new Uint8Array(60));
  assert.equal(await fetchPicture(key, r, f.ports), null);
  assert.equal(f.files.size, 0);
});

test("fetchPicture still returns the picture when there's no room to cache it", async () => {
  const key = newSyncKey();
  const f = fake();
  const r = ref("taste/a", { elsewhere: true });
  onServer(f, key, r, "big");
  f.ports.put = async () => {
    throw new Error("quota");
  };
  assert.equal(await (await fetchPicture(key, r, f.ports))!.text(), "big");
});

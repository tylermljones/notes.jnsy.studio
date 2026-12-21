import { test } from "node:test";
import assert from "node:assert/strict";
import {
  decryptLibrary,
  decryptNotes,
  encryptLibrary,
  encryptNotes,
  fromBase64Url,
  LiveDecryptError,
  liveKeyFrom,
  liveKeys,
  liveLinkHash,
  mergeNotes3,
  newLiveKey,
  newSyncKey,
  syncKeyFrom,
  syncKeys,
  syncLinkHash,
  syncSession,
  toBase64Url,
  writeTokenHash,
} from "../src/lib/live.ts";
import { buildNotesFile, NotesFileError } from "../src/lib/exchange.ts";
import { emptyLibrary } from "../src/lib/library.ts";
import type { Note, Project, Stem } from "../src/lib/db.ts";

const analysis = (duration: number) => ({ duration }) as unknown as Stem["analysis"];
const stem = (id: string, name: string, order = 0): Stem => ({
  id, name, fileName: `${name}.wav`, kind: "other", order, channels: 2, analysis: analysis(60), muted: false, soloed: false, volumeDb: 0,
});
const note = (id: string, start: number, text: string, extra: Partial<Note> = {}): Note => ({
  id, start, end: null, text, resolved: false, createdAt: 1, stemId: null, ...extra,
});
const session = (id: string, stems: Stem[], notes: Note[]): Project => ({ id, name: "Night Drive", createdAt: 1, updatedAt: 1, stems, mix: analysis(60), notes });

test("keys: base64url round trip, fixed lengths, different parts differ", () => {
  const bytes = Uint8Array.from({ length: 70 }, (_, i) => i * 7);
  assert.deepEqual(fromBase64Url(toBase64Url(bytes)), bytes);
  const key = newLiveKey();
  assert.match(key, /^[A-Za-z0-9_-]{43}$/);
  const k = liveKeys(key);
  assert.equal(k.room.length, 22);
  assert.equal(k.writeToken.length, 43);
  assert.equal(k.encKey.length, 32);
  assert.notEqual(k.room, liveKeys(newLiveKey()).room);
  assert.deepEqual(liveKeys(key), k); // deterministic
  assert.match(writeTokenHash(k.writeToken), /^[0-9a-f]{64}$/);
  assert.throws(() => liveKeys("short"));
});

test("links: finds the key in a whole link, a hash, or pasted text", () => {
  const key = newLiveKey();
  assert.equal(liveKeyFrom(`https://notes.jnsy.studio/${liveLinkHash(key)}`), key);
  assert.equal(liveKeyFrom(liveLinkHash(key)), key);
  assert.equal(liveKeyFrom(`see https://notes.jnsy.studio/#live=${key} thanks`), key);
  assert.equal(liveKeyFrom("#notes=abc"), null);
  assert.equal(liveKeyFrom(`#live=${key.slice(0, 40)}`), null);
});

test("encryption: round trip, no readable text, wrong key or room or tampering fails", () => {
  const file = buildNotesFile(session("p", [], [note("a", 1, "The snare is far too loud")]));
  const k = liveKeys(newLiveKey());
  const blob = encryptNotes(file, k);
  assert.deepEqual(decryptNotes(blob, k), file);
  assert.ok(!Buffer.from(fromBase64Url(blob)).toString("latin1").includes("snare"));
  assert.notEqual(encryptNotes(file, k), blob); // fresh nonce each time
  assert.throws(() => decryptNotes(blob, liveKeys(newLiveKey())), LiveDecryptError);
  assert.throws(() => decryptNotes(blob, { ...k, room: liveKeys(newLiveKey()).room }), LiveDecryptError);
  const bytes = fromBase64Url(blob);
  bytes[bytes.length - 1] ^= 1;
  assert.throws(() => decryptNotes(toBase64Url(bytes), k), LiveDecryptError);
  // Unlocks but isn't a notes file.
  const junk = liveKeys(newLiveKey());
  assert.throws(() => decryptNotes(encryptNotes({ nope: 1 } as never, junk), junk), NotesFileError);
});

test("mergeNotes3: one-sided changes, deletes, conflicts", () => {
  const base = [note("a", 1, "a"), note("b", 2, "b"), note("c", 3, "c"), note("d", 4, "d")];
  const local = [note("a", 1, "a edited", { updatedAt: 5 }), note("c", 3, "c"), note("d", 4, "d mine", { updatedAt: 9 }), note("l", 6, "new here")];
  const remote = [note("a", 1, "a"), note("b", 2, "b", { resolved: true }), note("d", 4, "d theirs", { updatedAt: 7 }), note("r", 5, "new there")];
  const out = mergeNotes3(base, local, remote);
  const by = Object.fromEntries(out.map((n) => [n.id, n]));
  assert.deepEqual(out.map((n) => n.id), ["a", "b", "d", "r", "l"]);
  assert.equal(by.a.text, "a edited"); // changed here only
  assert.equal(by.b.resolved, true); // deleted here but ticked there: the edit wins
  assert.equal(by.c, undefined); // deleted there, untouched here: gone
  assert.equal(by.d.text, "d mine"); // both edited: later wins
  assert.equal(mergeNotes3(base, local.slice(0, 3), remote).find((n) => n.id === "d")!.text, "d mine");
  // Neither side says when: the shared copy wins.
  const tie = mergeNotes3([note("x", 1, "x")], [note("x", 1, "here")], [note("x", 1, "there")]);
  assert.equal(tie[0].text, "there");
  // Deleted on both sides: stays gone.
  assert.deepEqual(mergeNotes3([note("x", 1, "x")], [], []), []);
});

test("syncSession: two sessions with different stem ids share notes", () => {
  // Alice starts the link. Bob opened the same stems, so his ids differ, and he has an extra stem.
  const alice = session("pa", [stem("a-vox", "vox"), stem("a-bass", "bass", 1)], [note("n1", 10, "vox harsh", { stemId: "a-vox" }), note("n2", 20, "bass loud", { stemId: "a-bass" })]);
  const first = syncSession(alice, null, null, 100);
  assert.ok(first.remoteChanged);
  assert.ok(!first.localChanged);
  assert.equal(first.doc.session.id, "pa");

  const bob = session("pb", [stem("b-vox", "vox"), stem("b-gtr", "gtr", 1)], []);
  const join = syncSession(bob, null, first.doc);
  assert.ok(join.localChanged);
  assert.deepEqual(join.notes.map((n) => n.stemId), ["b-vox", null]); // no bass here: on the mix
  assert.deepEqual(join.doc.session.stems.map((s) => s.id), ["a-vox", "a-bass", "b-gtr"]);
  assert.deepEqual(join.doc.notes.map((n) => n.stemId), ["a-vox", "a-bass"]); // the bass note keeps its stem

  // Bob ticks the bass note and adds one on his guitar.
  const bobNow = { ...bob, notes: [...join.notes.map((n) => (n.id === "n2" ? { ...n, resolved: true, updatedAt: 200 } : n)), note("n3", 30, "gtr buzz", { stemId: "b-gtr" })] };
  const bobPush = syncSession(bobNow, join.doc, join.doc);
  assert.ok(bobPush.remoteChanged);
  assert.deepEqual(bobPush.doc.notes.map((n) => [n.id, n.stemId, n.resolved]), [["n1", "a-vox", false], ["n2", "a-bass", true], ["n3", "b-gtr", false]]);

  // Alice pulls: she sees the tick, and the guitar note on the mix (she has no guitar).
  const alicePull = syncSession(alice, first.doc, bobPush.doc);
  assert.ok(alicePull.localChanged);
  assert.deepEqual(alicePull.notes.map((n) => [n.id, n.stemId, n.resolved]), [["n1", "a-vox", false], ["n2", "a-bass", true], ["n3", null, false]]);
  assert.ok(!alicePull.remoteChanged);

  // Settled: syncing again changes nothing on either side.
  const again = syncSession({ ...alice, notes: alicePull.notes }, alicePull.doc, alicePull.doc);
  assert.ok(!again.localChanged && !again.remoteChanged);
});

test("shared test vectors still match (the plugin checks against these)", async () => {
  const { readFileSync } = await import("node:fs");
  const { hkdfSync } = await import("node:crypto");
  const v = JSON.parse(readFileSync(new URL("./fixtures/live-vectors.json", import.meta.url), "utf8"));
  const k = liveKeys(v.key);
  assert.equal(k.room, v.room);
  assert.equal(k.writeToken, v.writeToken);
  assert.equal(writeTokenHash(k.writeToken), v.writeTokenHash);
  // Cross-check the key derivation against Node's own HKDF.
  const node = (info: string, n: number) => Buffer.from(hkdfSync("sha256", fromBase64Url(v.key), "stem-notes-live-v1", info, n));
  assert.equal(node("encrypt", 32).toString("hex"), v.encKeyHex);
  assert.equal(toBase64Url(node("room", 16)), v.room);
  const nonce = Uint8Array.from(Buffer.from(v.nonceHex, "hex"));
  assert.equal(encryptNotes(JSON.parse(v.plaintext), k, nonce), v.blob);
  assert.equal(JSON.stringify(decryptNotes(v.blob, k)), v.plaintext);
});

test("sync keys: differ from live keys for the same key text, deterministic", () => {
  const key = newLiveKey();
  const l = liveKeys(key);
  const s = syncKeys(key);
  assert.notEqual(s.room, l.room);
  assert.notEqual(s.writeToken, l.writeToken);
  assert.notDeepEqual(s.encKey, l.encKey);
  assert.equal(s.room.length, 22);
  assert.equal(s.encKey.length, 32);
  assert.deepEqual(syncKeys(key), s);
  assert.match(newSyncKey(), /^[A-Za-z0-9_-]{43}$/);
  assert.throws(() => syncKeys("short"));
});

test("sync links: finds sync= keys only, and live= ignores them", () => {
  const key = newSyncKey();
  assert.equal(syncLinkHash(key), `#sync=${key}`);
  assert.equal(syncKeyFrom(`https://notes.jnsy.studio/${syncLinkHash(key)}`), key);
  assert.equal(syncKeyFrom(syncLinkHash(key)), key);
  assert.equal(syncKeyFrom(`paste: #sync=${key} thanks`), key);
  assert.equal(syncKeyFrom(`#live=${key}`), null);
  assert.equal(syncKeyFrom(`#sync=${key.slice(0, 40)}`), null);
  assert.equal(liveKeyFrom(`#sync=${key}`), null);
});

test("library encryption: round trip, unreadable, wrong key fails", () => {
  const doc = emptyLibrary();
  doc.groups["g"] = { id: "g", name: "Secret album plans", order: 0 } as never;
  const k = syncKeys(newSyncKey());
  const blob = encryptLibrary(doc, k);
  assert.deepEqual(decryptLibrary(blob, k), doc);
  assert.ok(!Buffer.from(fromBase64Url(blob)).toString("latin1").includes("Secret"));
  assert.notEqual(encryptLibrary(doc, k), blob);
  assert.throws(() => decryptLibrary(blob, syncKeys(newSyncKey())), LiveDecryptError);
  const bytes = fromBase64Url(blob);
  bytes[bytes.length - 1] ^= 1;
  assert.throws(() => decryptLibrary(toBase64Url(bytes), k), LiveDecryptError);
});

test("a sync key can't open an audio room, and the reverse", () => {
  const key = newLiveKey(); // the same key text used both ways, the worst case
  const live = liveKeys(key);
  const sync = syncKeys(key);
  const file = buildNotesFile(session("p", [], [note("a", 1, "hello")]));
  assert.throws(() => decryptNotes(encryptNotes(file, live), sync), LiveDecryptError);
  assert.throws(() => decryptLibrary(encryptLibrary(emptyLibrary(), sync), live), LiveDecryptError);
  // Even with the room id forced to match, the encryption key differs.
  assert.throws(() => decryptLibrary(encryptLibrary(emptyLibrary(), sync), { ...live, room: sync.room }), LiveDecryptError);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { fitWithin, MAX_PICTURE_BYTES, MAX_ROOM_PICTURE_BYTES, picturesIn, syncedSlot } from "../src/lib/pictures.ts";
import { newJournal, type Asset, type Journal, type TasteItem } from "../src/lib/journal.ts";
import { decryptPicture, encryptPicture, LiveDecryptError, newSyncKey, pictureId, syncKeys } from "../src/lib/live.ts";

const item = (id: string, kind: TasteItem["kind"], extra: Partial<TasteItem> = {}): TasteItem => ({ id, kind, title: id, note: "", createdAt: 1, ...extra });
const asset = (id: string, fileName: string, extra: Partial<Asset> = {}): Asset => ({ id, name: id, kind: "", why: "", hasFile: true, fileName, createdAt: 1, ...extra });
const fileRef = (type: string, addedAt: number) => ({ name: "f", size: 1, type, addedAt });

test("picturesIn: one ref for each kind of picture", () => {
  const j: Journal = {
    ...newJournal("j", "visual"),
    taste: [item("a", "image"), item("b", "link", { preview: { hasImage: true }, fileElsewhere: true })],
    releaseItems: [item("c", "image", { fileElsewhere: true })],
    assets: [asset("d", "Cover.JPEG"), asset("e", "shot.heic", { fileElsewhere: true })],
    draft: fileRef("image/png", 111),
    final: { ...fileRef("image/jpeg", 222), fileElsewhere: true },
  };
  const ref = (slot: string, version: string, elsewhere: boolean) => ({ journalId: j.id, slot, version, elsewhere });
  assert.deepEqual(picturesIn(j), [
    ref("taste/a", "", false),
    ref("taste/b", "", true),
    ref("release/c", "", true),
    // Assets are named by file, so two devices' different files never share a stored copy.
    ref("asset/d", "Cover.JPEG", false),
    ref("asset/e", "shot.heic", true),
    ref("draft", "111", false),
    ref("final", "222", true),
  ]);
});

test("picturesIn: nothing for other files", () => {
  const j: Journal = {
    ...newJournal("j", "music"),
    taste: [item("v", "video"), item("a", "audio"), item("p", "pdf"), item("l", "link"), item("m", "link", { preview: { site: "x" } })],
    assets: [asset("z", "stems.zip"), asset("n", "shot.png", { hasFile: false }), asset("u", "x.png", { fileName: undefined })],
    draft: fileRef("audio/wav", 1),
    final: fileRef("application/pdf", 2),
  };
  assert.deepEqual(picturesIn(j), []);
  delete j.releaseItems; // older journals don't have it
  assert.deepEqual(picturesIn(j), []);
});

test("sizes and names", () => {
  assert.equal(MAX_PICTURE_BYTES, 1_048_576);
  assert.equal(MAX_ROOM_PICTURE_BYTES, 209_715_200);
  assert.equal(syncedSlot("draft", "111"), "synced/draft@111");
  assert.equal(syncedSlot("taste/a", ""), "synced/taste/a@");
});

test("fitWithin: shrinks the longest side, never enlarges, never below 1", () => {
  assert.deepEqual(fitWithin(4000, 3000), { width: 1600, height: 1200 });
  assert.deepEqual(fitWithin(3000, 4000), { width: 1200, height: 1600 });
  assert.deepEqual(fitWithin(800, 600), { width: 800, height: 600 });
  assert.deepEqual(fitWithin(10000, 1), { width: 1600, height: 1 });
  assert.deepEqual(fitWithin(1000, 333, 100), { width: 100, height: 33 });
});

test("pictureId: stable, 22 characters, changes with key, journal, slot and version", () => {
  const key = newSyncKey();
  const keys = syncKeys(key);
  const ref = { journalId: "j1", slot: "final", version: "1" };
  const id = pictureId(keys, ref);
  assert.match(id, /^[A-Za-z0-9_-]{22}$/);
  assert.equal(pictureId(syncKeys(key), { ...ref }), id);
  assert.notEqual(pictureId(syncKeys(newSyncKey()), ref), id);
  assert.notEqual(pictureId(keys, { ...ref, journalId: "j2" }), id);
  assert.notEqual(pictureId(keys, { ...ref, slot: "draft" }), id);
  assert.notEqual(pictureId(keys, { ...ref, version: "2" }), id); // a replaced file gets a new name
});

// Fixed answers. If these change, the other device can no longer find or open pictures already stored.
test("pictureId and encryptPicture: fixed test vectors", () => {
  const keys = syncKeys("AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8"); // bytes 0 to 31
  assert.equal(keys.room, "rv3jqybmynHT3T6sgAba9g");
  const id = pictureId(keys, { journalId: "j1", slot: "final", version: "1" });
  assert.equal(id, "qQsx2yNNlyawufLLH_2Dww");
  const sealed = encryptPicture(new TextEncoder().encode("picture"), keys, id, new Uint8Array(24).fill(7));
  assert.equal(Buffer.from(sealed).toString("hex"), "0707070707070707070707070707070707070707070707076e1b2f8026728a185647d60e637ca08525e29751e9bfdc");
});

test("picture encryption: round trip; another id, key, room or tampering fails", () => {
  const keys = syncKeys(newSyncKey());
  const plain = Uint8Array.from({ length: 5000 }, (_, i) => i % 251);
  const sealed = encryptPicture(plain, keys, "id-a");
  assert.deepEqual(decryptPicture(sealed, keys, "id-a"), plain);
  assert.equal(sealed.length, 24 + plain.length + 16);
  assert.notDeepEqual(encryptPicture(plain, keys, "id-a"), sealed); // fresh nonce each time
  const nonce = new Uint8Array(24).fill(7);
  assert.deepEqual(encryptPicture(plain, keys, "id-a", nonce).subarray(0, 24), nonce);
  assert.throws(() => decryptPicture(sealed, keys, "id-b"), LiveDecryptError);
  assert.throws(() => decryptPicture(sealed, syncKeys(newSyncKey()), "id-a"), LiveDecryptError);
  assert.throws(() => decryptPicture(sealed, { ...keys, room: "elsewhere" }, "id-a"), LiveDecryptError);
  assert.throws(() => decryptPicture(sealed.subarray(0, 10), keys, "id-a"), LiveDecryptError);
  const bad = sealed.slice();
  bad[bad.length - 1] ^= 1;
  assert.throws(() => decryptPicture(bad, keys, "id-a"), LiveDecryptError);
});

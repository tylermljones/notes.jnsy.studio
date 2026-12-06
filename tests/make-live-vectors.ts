// Writes tests/fixtures/live-vectors.json: fixed inputs and the outputs this code gives, so the plugin
// (which reimplements the same steps in C++) can check it agrees byte for byte.
// Run: node --experimental-strip-types tests/make-live-vectors.ts
import { writeFileSync } from "node:fs";
import { encryptNotes, liveKeys, toBase64Url, writeTokenHash } from "../src/lib/live.ts";
import type { NotesFile } from "../src/lib/exchange.ts";

const key = toBase64Url(Uint8Array.from({ length: 32 }, (_, i) => i));
const keys = liveKeys(key);
const nonce = Uint8Array.from({ length: 24 }, (_, i) => 0x80 + i);
const file: NotesFile = {
  format: "stem-notes",
  version: 1,
  exportedAt: 1700000000000,
  session: { id: "p1", name: "Night Drive", duration: 183.4, stems: [{ id: "s1", name: "vox", fileName: "vox.wav", kind: "vocals", duration: 183.4 }] },
  notes: [{ id: "n1", start: 12.3, end: null, text: "S’s are harsh", resolved: false, createdAt: 1, stemId: "s1", updatedAt: 2 }],
};
const vectors = {
  about: "Live link test vectors. Inputs: key, nonce, plaintext. Everything else is derived. See src/lib/live.ts.",
  key,
  room: keys.room,
  writeToken: keys.writeToken,
  writeTokenHash: writeTokenHash(keys.writeToken),
  encKeyHex: Buffer.from(keys.encKey).toString("hex"),
  nonceHex: Buffer.from(nonce).toString("hex"),
  plaintext: JSON.stringify(file),
  blob: encryptNotes(file, keys, nonce),
};
writeFileSync(new URL("./fixtures/live-vectors.json", import.meta.url), JSON.stringify(vectors, null, 2) + "\n");
console.log("wrote live-vectors.json");

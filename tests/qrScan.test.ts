import { test } from "node:test";
import assert from "node:assert/strict";
import { newSyncKey, syncKeyFrom } from "../src/lib/live.ts";
import { qrFor } from "../src/lib/qrCode.ts";
import { readQr } from "../src/lib/qrScan.ts";
import { syncLinkFor } from "../src/lib/syncLink.ts";

// Draws the code the way SyncMenu does, as white pixels with black squares.
function pixelsFor(text: string, scale = 6) {
  const qr = qrFor(text);
  const side = qr.viewSize * scale;
  const px = new Uint8ClampedArray(side * side * 4).fill(255);
  for (const m of qr.path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    for (let dy = 0; dy < scale; dy++)
      for (let dx = 0; dx < scale; dx++) {
        const i = ((Number(m[2]) * scale + dy) * side + Number(m[1]) * scale + dx) * 4;
        px[i] = px[i + 1] = px[i + 2] = 0;
      }
  }
  return { px, side };
}

test("a code made for a sync link reads back to the same link and key", () => {
  const key = newSyncKey();
  const link = syncLinkFor(key, { origin: "https://notes.example", pathname: "/" });
  const { px, side } = pixelsFor(link);
  const text = readQr(px, side, side);
  assert.equal(text, link);
  assert.equal(syncKeyFrom(text!), key);
});

test("a blank frame has no code", () => {
  assert.equal(readQr(new Uint8ClampedArray(50 * 50 * 4).fill(255), 50, 50), null);
});

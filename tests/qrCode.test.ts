import { test } from "node:test";
import assert from "node:assert/strict";
import { newSyncKey } from "../src/lib/live.ts";
import { syncLinkFor } from "../src/lib/syncLink.ts";
import { qrFor } from "../src/lib/qrCode.ts";

const link = () => syncLinkFor(newSyncKey(), { origin: "https://notes.example", pathname: "/" });

// Reads which squares are dark back out of the path.
function grid(q: ReturnType<typeof qrFor>) {
  const dark = new Set<string>();
  for (const m of q.path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) dark.add(`${Number(m[1]) - 4},${Number(m[2]) - 4}`);
  return (r: number, c: number) => dark.has(`${c},${r}`);
}

test("a sync link makes a valid-size square code", () => {
  const q = qrFor(link());
  assert.equal((q.size - 17) % 4, 0, "QR sizes are 21, 25, 29 ...");
  assert.equal(q.viewSize, q.size + 8);
});

test("the three corner finder patterns are drawn, and the fourth corner is not", () => {
  const q = qrFor(link());
  const dark = grid(q);
  const finderOk = (r0: number, c0: number) => {
    for (let r = 0; r < 7; r++)
      for (let c = 0; c < 7; c++) {
        const edge = r === 0 || r === 6 || c === 0 || c === 6;
        const centre = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        if (dark(r0 + r, c0 + c) !== (edge || centre)) return false;
      }
    return true;
  };
  assert.ok(finderOk(0, 0));
  assert.ok(finderOk(0, q.size - 7));
  assert.ok(finderOk(q.size - 7, 0));
});

test("the same link always gives the same code, and a different link a different one", () => {
  const a = link();
  assert.equal(qrFor(a).path, qrFor(a).path);
  assert.notEqual(qrFor(a).path, qrFor(link()).path);
});

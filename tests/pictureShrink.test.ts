import { test } from "node:test";
import assert from "node:assert/strict";
import { shrinkPicture } from "../src/lib/pictureShrink.ts";
import { encryptPicture, newSyncKey, syncKeys } from "../src/lib/live.ts";
import { MAX_PICTURE_BYTES, MAX_SHRUNK_BYTES } from "../src/lib/pictures.ts";

// Just enough of a browser. `sizes` are what the canvas hands back, one per try.
function browser(sizes: number[]) {
  const qualities: number[] = [];
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ fillRect: () => {}, drawImage: () => {} }),
    toBlob: (done: (b: Blob) => void, _type: string, quality: number) => {
      qualities.push(quality);
      done(new Blob([new Uint8Array(sizes.shift()!)]));
    },
  };
  Object.assign(globalThis, { createImageBitmap: async () => ({ width: 10, height: 10, close: () => {} }), document: { createElement: () => canvas } });
  return qualities;
}

test("the size limit leaves room for what encryption adds", async () => {
  const sealed = encryptPicture(new Uint8Array(MAX_SHRUNK_BYTES), syncKeys(newSyncKey()), "id");
  assert.equal(sealed.length, MAX_PICTURE_BYTES);

  let qualities = browser([MAX_SHRUNK_BYTES]);
  assert.equal((await shrinkPicture(new Blob()))?.size, MAX_SHRUNK_BYTES);
  assert.deepEqual(qualities, [0.8]);

  qualities = browser([MAX_SHRUNK_BYTES + 1, MAX_SHRUNK_BYTES]);
  assert.equal((await shrinkPicture(new Blob()))?.size, MAX_SHRUNK_BYTES);
  assert.deepEqual(qualities, [0.8, 0.6]);

  browser([MAX_PICTURE_BYTES, MAX_PICTURE_BYTES]);
  assert.equal(await shrinkPicture(new Blob()), null);
});

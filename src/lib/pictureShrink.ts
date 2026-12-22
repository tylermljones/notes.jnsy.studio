// Makes the smaller copy of a picture that syncs to other devices. Browser only (needs a canvas).

import { fitWithin, MAX_PICTURE_BYTES } from "./pictures.ts";

const jpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("couldn't save the picture"))), "image/jpeg", quality));

/**
 * A JPEG no bigger than the cap, or null if the browser can't read the picture or it still won't fit.
 * Throws if the canvas itself fails, which is worth trying again later.
 */
export async function shrinkPicture(blob: Blob): Promise<Blob | null> {
  const picture = await createImageBitmap(blob).catch(() => null);
  if (!picture) return null;
  try {
    const canvas = document.createElement("canvas");
    Object.assign(canvas, fitWithin(picture.width, picture.height));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    // JPEG has no transparency, which would otherwise come out black.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.8, 0.6]) {
      const out = await jpeg(canvas, quality);
      if (out.size <= MAX_PICTURE_BYTES) return out;
    }
    return null;
  } finally {
    picture.close();
  }
}

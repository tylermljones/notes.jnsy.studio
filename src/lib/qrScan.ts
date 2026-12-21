// Reads a QR code out of one camera frame. Pure, so Node tests can cover it.

import jsQR from "jsqr";

/** The text in the QR code in these RGBA pixels, or null if there isn't one. */
export function readQr(pixels: Uint8ClampedArray, width: number, height: number): string | null {
  // Only one orientation: our codes are dark on light, and skipping the inverted try halves the work per frame.
  return jsQR(pixels, width, height, { inversionAttempts: "dontInvert" })?.data ?? null;
}

// Turns a link into a QR code as plain SVG path data, so the page can draw it
// with no scripts, images or CSP changes. Kept pure so Node tests can cover it.

import qrcode from "qrcode-generator";

export type QrCode = {
  /** Squares per side, not counting the quiet border. */
  size: number;
  /** One path that fills every dark square. Units are squares, with a 4-square border on each side. */
  path: string;
  /** Side of the whole picture in squares, border included. */
  viewSize: number;
};

// The spec asks for 4 squares of quiet space; phone cameras struggle without it.
const BORDER = 4;

export function qrFor(text: string): QrCode {
  // Level M repairs up to about 15% damage: enough for a screen glare, still small enough to scan fast.
  const qr = qrcode(0, "M");
  qr.addData(text, "Byte");
  qr.make();
  const size = qr.getModuleCount();
  let path = "";
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (qr.isDark(r, c)) path += `M${c + BORDER} ${r + BORDER}h1v1h-1z`;
    }
  }
  return { size, path, viewSize: size + BORDER * 2 };
}

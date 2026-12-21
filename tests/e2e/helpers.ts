import type { Page } from "@playwright/test";

const SR = 44100;

/** A 16-bit PCM WAV from per-channel sample functions. */
export function wav(seconds: number, channels: ((i: number) => number)[]) {
  const frames = Math.round(seconds * SR);
  const n = channels.length;
  const buf = Buffer.alloc(44 + frames * n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + frames * n * 2, 4); buf.write("WAVE", 8);
  buf.write("fmt ", 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(n, 22);
  buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * n * 2, 28); buf.writeUInt16LE(n * 2, 32); buf.writeUInt16LE(16, 34);
  buf.write("data", 36); buf.writeUInt32LE(frames * n * 2, 40);
  for (let i = 0; i < frames; i++)
    for (let c = 0; c < n; c++) buf.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(channels[c](i) * 32767))), 44 + (i * n + c) * 2);
  return buf;
}

export const sin = (f: number, a: number) => (i: number) => a * Math.sin((2 * Math.PI * f * i) / SR);
// Deterministic noise, so runs are repeatable.
const noise = (a: number) => (i: number) => a * (((Math.sin(i * 12.9898) * 43758.5453) % 1) * 2 - 1);
const kick = (i: number) => {
  const t = (i % (SR / 2)) / SR;
  return 0.8 * Math.exp(-t * 18) * Math.sin(2 * Math.PI * 55 * t);
};
const hat = (i: number) => (i % (SR / 4) < SR / 40 ? noise(0.3)(i) : 0);
const bassL = sin(82, 0.5);

export const STEMS = [
  { name: "Kick_bounce.wav", data: wav(3, [kick, (i) => 0.9 * kick(i)]) }, // slightly wider than mono
  { name: "Bass.wav", data: wav(3, [bassL, bassL]) }, // mono saved as stereo
  { name: "03 - Pad (stem).wav", data: wav(3, [sin(440, 0.2), sin(554, 0.2)]) },
  { name: "Hats_print.wav", data: wav(3, [hat, (i) => hat(i + 3)]) },
];

export function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => {
    // Chrome asks for /favicon.ico by itself on non-HTML pages (the v1 test seeds from /icon.svg). Not the app's.
    if (m.type() === "error" && !m.location().url.endsWith("/favicon.ico")) errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

export async function dropFiles(page: Page, files: { name: string; data: Buffer }[]) {
  await page.evaluate(
    (fs) => {
      const dt = new DataTransfer();
      for (const f of fs) dt.items.add(new File([Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0))], f.name, { type: "audio/wav" }));
      const target = document.querySelector("main.library")!;
      target.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    },
    files.map((f) => ({ name: f.name, b64: f.data.toString("base64") })),
  );
}


/** One short song, for tests that need an audio file. */
export const SONG = { name: "Song.wav", data: wav(3, [sin(220, 0.4), sin(330, 0.3)]) };

/**
 * Journals open with every section folded. Most tests need the fields in view, so this answers
 * "which sections are open" with all of them. folds.spec.ts is the one place that doesn't use it.
 */
export async function openSectionsByDefault(context: import("@playwright/test").BrowserContext) {
  await context.addInitScript(() => {
    const ids = ["brief", "taste", "assets", "draft", "audit", "tighten", "release"];
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key: string) {
      return key.startsWith("open-stages:") ? JSON.stringify(ids) : get.call(this, key);
    };
  });
}

import { test, expect, type Page } from "@playwright/test";

const SR = 44100;

/** A 16-bit PCM WAV from per-channel sample functions. */
function wav(seconds: number, channels: ((i: number) => number)[]) {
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

const sin = (f: number, a: number) => (i: number) => a * Math.sin((2 * Math.PI * f * i) / SR);
// Deterministic noise, so runs are repeatable.
const noise = (a: number) => (i: number) => a * (((Math.sin(i * 12.9898) * 43758.5453) % 1) * 2 - 1);
const kick = (i: number) => {
  const t = (i % (SR / 2)) / SR;
  return 0.8 * Math.exp(-t * 18) * Math.sin(2 * Math.PI * 55 * t);
};
const hat = (i: number) => (i % (SR / 4) < SR / 40 ? noise(0.3)(i) : 0);
const bassL = sin(82, 0.5);

const STEMS = [
  { name: "Kick_bounce.wav", data: wav(3, [kick, (i) => 0.9 * kick(i)]) }, // slightly wider than mono
  { name: "Bass.wav", data: wav(3, [bassL, bassL]) }, // mono saved as stereo
  { name: "03 - Pad (stem).wav", data: wav(3, [sin(440, 0.2), sin(554, 0.2)]) },
  { name: "Hats_print.wav", data: wav(3, [hat, (i) => hat(i + 3)]) },
];

function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

async function dropFiles(page: Page, files: { name: string; data: Buffer }[]) {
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

const startTimes = (page: Page) =>
  page.evaluate(() => {
    const hook = (window as unknown as { __stemNotesEngine?: { lastStartTimes: Map<string, number> } }).__stemNotesEngine;
    return [...(hook?.lastStartTimes.values() ?? [])];
  });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("stemNotesDebug", "1"));
});

test("import stems, play in sync, mute/solo, stem notes, collapse", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await dropFiles(page, STEMS);

  const lanes = page.locator(".tl-stem");
  await expect(lanes).toHaveCount(4, { timeout: 30_000 });
  // Track numbers aren't on every file, so lanes go by kind: drums (hats, kick), bass, synth.
  await expect(page.locator(".tl-stem .stem-name")).toHaveText(["hats", "kick", "bass", "pad"]);
  const kinds = { hats: "drums", kick: "drums", bass: "bass", pad: "synth" };
  for (const [name, kind] of Object.entries(kinds)) await expect(page.getByLabel(`Kind of ${name}`)).toHaveValue(kind);

  // The mono-in-stereo bass was stored as one channel.
  const channels = await page.evaluate(
    () =>
      new Promise<Record<string, number>>((resolve, reject) => {
        const req = indexedDB.open("stem-notes");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const all = req.result.transaction("projects").objectStore("projects").getAll();
          all.onsuccess = () => {
            const p = all.result[0];
            resolve(Object.fromEntries(p.stems.map((s: { name: string; channels: number }) => [s.name, s.channels])));
            req.result.close();
          };
        };
      }),
  );
  expect(channels).toEqual({ hats: 2, kick: 2, bass: 1, pad: 2 });

  // Every stem starts on the same `when`.
  await page.getByRole("button", { name: "Play" }).click();
  await expect.poll(async () => (await startTimes(page)).length).toBe(4);
  const first = await startTimes(page);
  expect(new Set(first).size).toBe(1);

  // Pause, seek, play again: still locked, on a new `when`.
  await page.getByRole("button", { name: "Pause" }).click();
  const mixArea = page.locator('.wave-area[data-lane="mix"]');
  const box = (await mixArea.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
  await page.getByRole("button", { name: "Play" }).click();
  await expect.poll(async () => (await startTimes(page))[0]).not.toBe(first[0]);
  const second = await startTimes(page);
  expect(second).toHaveLength(4);
  expect(new Set(second).size).toBe(1);
  await page.getByRole("button", { name: "Pause" }).click();

  // Solo bass, then Shift+S clears every solo.
  await page.getByRole("button", { name: "Solo bass" }).click();
  await expect(page.getByRole("button", { name: "Solo bass" })).toHaveAttribute("aria-pressed", "true");
  for (const n of ["hats", "kick", "pad"]) await expect(page.getByRole("button", { name: `Solo ${n}` })).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator('.tl-stem[data-stem="kick"] .wave-area')).toHaveClass(/inaudible/);
  await page.keyboard.press("Shift+S");
  for (const n of ["hats", "kick", "bass", "pad"]) await expect(page.getByRole("button", { name: `Solo ${n}` })).toHaveAttribute("aria-pressed", "false");

  // Drag across the hats lane, add a note: it belongs to hats.
  const hats = (await page.locator('.tl-stem[data-stem="hats"] .wave-area').boundingBox())!;
  await page.mouse.move(hats.x + hats.width * 0.2, hats.y + hats.height / 2);
  await page.mouse.down();
  await page.mouse.move(hats.x + hats.width * 0.3, hats.y + hats.height / 2, { steps: 5 });
  await page.mouse.move(hats.x + hats.width * 0.4, hats.y + hats.height / 2, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press("c");
  const chip = page.locator(".note-stem").first();
  await expect(chip.locator("option:checked")).toHaveText("hats");
  await page.getByLabel("Note", { exact: true }).fill("hats too bright here");
  await page.waitForTimeout(800); // debounced save

  // Reload and reopen: the note persisted on hats.
  await page.reload();
  await page.locator(".recent-open").first().click();
  await expect(page.locator(".tl-stem")).toHaveCount(4, { timeout: 30_000 });
  await expect(page.locator(".note-stem").first().locator("option:checked")).toHaveText("hats");
  await expect(page.getByLabel("Note", { exact: true })).toHaveValue("hats too bright here");

  // Collapse the stems: the mix lane still shows the hats note's tick.
  await page.getByRole("button", { name: "collapse stems" }).click();
  await expect(page.locator(".tl-stem")).toHaveCount(0);
  await expect(page.locator('.mix-tick[data-stem-name="hats"]')).toBeVisible();

  expect(errors).toEqual([]);
});

test("a Phase 1 (v1) project opens as a one-stem project with its notes", async ({ page }) => {
  const errors = watchErrors(page);
  // Seed from a same-origin page that doesn't run the app, so nothing opens the database at v2 first.
  await page.goto("/icon.svg");
  const audio = wav(2, [sin(440, 0.3), sin(440, 0.3)]).toString("base64");
  await page.evaluate(
    (b64) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open("stem-notes", 1);
        req.onupgradeneeded = () => {
          const d = req.result;
          d.createObjectStore("projects", { keyPath: "id" }).createIndex("updatedAt", "updatedAt");
          d.createObjectStore("audio");
        };
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const d = req.result;
          const tx = d.transaction(["projects", "audio"], "readwrite");
          const n = 200;
          const arr = (v: number) => new Float32Array(n).fill(v);
          tx.objectStore("projects").put({
            id: "old-1",
            name: "old mix",
            fileName: "Old Mix.wav",
            createdAt: 1,
            updatedAt: 2,
            analysis: {
              version: 1, sampleRate: 44100, duration: 2, channels: 2, sliceSeconds: 0.01,
              loud: arr(-20), lo: arr(0.1), mid: arr(0.1), hi: arr(0.1), shortTerm: new Float32Array(0),
              integrated: -20, maxMomentary: -19, maxShortTerm: -20, samplePeakDb: -10.5,
            },
            notes: [
              { id: "a", start: 0.5, end: null, text: "first thought", resolved: false, createdAt: 3 },
              { id: "b", start: 1, end: 1.5, text: "second thought", resolved: true, createdAt: 4 },
            ],
          });
          tx.objectStore("audio").put(new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: "audio/wav" }), "old-1");
          tx.oncomplete = () => {
            d.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    audio,
  );

  await page.goto("/");
  await expect(page.locator(".recent-open")).toContainText("1 stem");
  await page.locator(".recent-open").first().click();
  await expect(page.locator(".tl-stem")).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator(".tl-stem .stem-name")).toHaveText("mix");
  await expect(page.getByLabel("Note", { exact: true }).nth(0)).toHaveValue("first thought");
  await expect(page.getByLabel("Note", { exact: true }).nth(1)).toHaveValue("second thought");
  await expect(page.locator(".note-stem option:checked")).toHaveText(["mix", "mix"]);
  expect(errors).toEqual([]);
});

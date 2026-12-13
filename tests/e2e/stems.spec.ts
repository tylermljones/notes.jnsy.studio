import { test, expect, type Page } from "@playwright/test";
import { dropFiles, sin, STEMS, watchErrors, wav } from "./helpers";

const startTimes = (page: Page) =>
  page.evaluate(() => {
    const hook = (window as unknown as { __stemNotesEngine?: { lastStartTimes: Map<string, number> } }).__stemNotesEngine;
    return [...(hook?.lastStartTimes.values() ?? [])];
  });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("stemNotesDebug", "1"));
});

test("dropping several files opens the first as one mix lane", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  // Old multi-stem sessions already saved in a browser still open, but there is no way to make new ones.
  // Seed one by dropping the stems through the app's own import, which now keeps one file.
  await dropFiles(page, STEMS);
  await expect(page.locator('.wave-area[data-lane="mix"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".warning")).toContainText("only");
  await expect(page.locator(".tl-stem")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^(Mute|Solo) / })).toHaveCount(0);

  // Play and pause work, and a note can be dropped with C.
  await page.getByRole("button", { name: "Play" }).click();
  await expect.poll(async () => (await startTimes(page)).length).toBe(1);
  await page.getByRole("button", { name: "Pause" }).click();
  await page.keyboard.press("c");
  await page.getByLabel("Note", { exact: true }).fill("kick too loud");
  await page.waitForTimeout(800); // debounced save
  await page.reload();
  await page.locator(".recent-open").first().click();
  await expect(page.getByLabel("Note", { exact: true })).toHaveValue("kick too loud", { timeout: 30_000 });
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
  await expect(page.locator(".recent-open")).toContainText("old mix");
  await page.locator(".recent-open").first().click();
  await expect(page.locator('.wave-area[data-lane="mix"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByLabel("Note", { exact: true }).nth(0)).toHaveValue("first thought");
  await expect(page.getByLabel("Note", { exact: true }).nth(1)).toHaveValue("second thought");
  expect(errors).toEqual([]);
});

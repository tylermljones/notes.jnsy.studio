import { test, expect, type Page } from "@playwright/test";
import { dropFiles, openSectionsByDefault, sin, SONG, watchErrors, wav } from "./helpers";

test.beforeEach(({ context }) => openSectionsByDefault(context));

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("stemNotesDebug", "1"));
});

type Hook = { lastStartTimes: Map<string, number>; engine: { time: number; listening: string; refMatchDb: number; playing: boolean } };
const engineState = (page: Page) =>
  page.evaluate(() => {
    const h = (window as unknown as { __stemNotesEngine: Hook }).__stemNotesEngine;
    return { time: h.engine.time, listening: h.engine.listening, refMatchDb: h.engine.refMatchDb, starts: Object.fromEntries(h.lastStartTimes) };
  });

/** The visible window, read from the overview strip as fractions of the track. */
const windowShown = (page: Page) =>
  page.locator(".tl-overview-window").evaluate((el) => ({ left: parseFloat((el as HTMLElement).style.left) / 100, width: parseFloat((el as HTMLElement).style.width) / 100 }));

test("loop a selection: playback wraps inside it", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await dropFiles(page, [SONG]);
  await expect(page.locator('.wave-area[data-lane="mix"]')).toBeVisible({ timeout: 30_000 });

  // Nothing selected: the loop button has nothing to loop.
  await expect(page.getByRole("button", { name: /^Loop/ })).toBeDisabled();

  const mix = (await page.locator('.wave-area[data-lane="mix"]').boundingBox())!;
  const y = mix.y + mix.height / 2;
  await page.mouse.move(mix.x + mix.width * 0.2, y);
  await page.mouse.down();
  await page.mouse.move(mix.x + mix.width * 0.5, y, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.press("l");
  await expect(page.getByTestId("loop-band")).toBeVisible();
  await expect(page.getByRole("button", { name: /Looping/ })).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Play" }).click();
  // The loop is 0.9 s long; over 2.5 s every reading stays inside it.
  const seen: number[] = [];
  for (let i = 0; i < 25; i++) {
    seen.push((await engineState(page)).time);
    await page.waitForTimeout(100);
  }
  for (const t of seen) expect(t).toBeGreaterThanOrEqual(0.6 - 0.02), expect(t).toBeLessThanOrEqual(1.5 + 0.02);
  // It really wrapped: the readings went down at least once.
  expect(seen.some((t, i) => i > 0 && t < seen[i - 1])).toBe(true);
  const { starts } = await engineState(page);
  expect(new Set(Object.values(starts)).size).toBe(1);

  await page.keyboard.press("l");
  await expect(page.getByTestId("loop-band")).toHaveCount(0);
  await page.getByRole("button", { name: "Pause" }).click();
  expect(errors).toEqual([]);
});

test("zoom and scroll, reference A/B, note search", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  // One 20 s mix, so there's room to zoom.
  await dropFiles(page, [{ name: "Long Mix.wav", data: wav(20, [sin(220, 0.2), sin(220, 0.2)]) }]);
  await expect(page.locator('.wave-area[data-lane="mix"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".tl-overview")).toHaveCount(0);

  // = zooms in around the playhead (at 0): half the track shows, from the start.
  await page.keyboard.press("=");
  await expect(page.locator(".tl-overview")).toBeVisible();
  let w = await windowShown(page);
  expect(w.width).toBeCloseTo(0.5, 3);
  expect(w.left).toBeCloseTo(0, 3);
  await expect(page.locator(".wave-ruler span").last()).toHaveText("0:10");

  // Ctrl + wheel zooms further in.
  const mix = (await page.locator('.wave-area[data-lane="mix"]').boundingBox())!;
  await page.mouse.move(mix.x + mix.width * 0.5, mix.y + mix.height / 2);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -200);
  await page.keyboard.up("Control");
  await expect.poll(async () => (await windowShown(page)).width).toBeLessThan(0.5);

  // Shift + wheel scrolls later in the track.
  const before = (await windowShown(page)).left;
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, 300);
  await page.keyboard.up("Shift");
  await expect.poll(async () => (await windowShown(page)).left).toBeGreaterThan(before);

  // Clicking the middle of the zoomed view seeks to the middle of what's showing.
  w = await windowShown(page);
  await page.mouse.click(mix.x + mix.width * 0.5, mix.y + mix.height / 2);
  expect((await engineState(page)).time).toBeCloseTo((w.left + w.width / 2) * 20, 0);

  await page.getByRole("button", { name: "show whole track" }).click();
  await expect(page.locator(".tl-overview")).toHaveCount(0);

  // A louder reference is turned down to match, and R flips to it on the same clock.
  await page.getByTestId("reference-input").setInputFiles({ name: "Loud_Reference.wav", mimeType: "audio/wav", buffer: wav(20, [sin(1000, 0.9), sin(1000, 0.9)]) });
  await expect(page.locator(".ref-name")).toHaveText("Loud Reference", { timeout: 30_000 });
  const { refMatchDb } = await engineState(page);
  expect(refMatchDb).toBeLessThan(-5);
  await expect(page.locator(".ref-match")).toContainText(`−${Math.abs(refMatchDb).toFixed(1)} dB to match`);
  await page.keyboard.press("r");
  await expect(page.getByRole("button", { name: "reference" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("listening to the reference")).toBeVisible();
  expect((await engineState(page)).listening).toBe("ref");
  await page.getByRole("button", { name: "Play" }).click();
  await expect.poll(async () => Object.keys((await engineState(page)).starts).length).toBe(2);
  const { starts } = await engineState(page);
  expect(new Set(Object.values(starts)).size).toBe(1);
  await page.getByRole("button", { name: "Pause" }).click();
  await page.keyboard.press("r");
  expect((await engineState(page)).listening).toBe("mix");

  // Search notes.
  for (const [x, text] of [[0.1, "snare is boxy"], [0.6, "vocal too quiet"]] as const) {
    await page.locator('.wave-area[data-lane="mix"]').scrollIntoViewIfNeeded();
    const m = (await page.locator('.wave-area[data-lane="mix"]').boundingBox())!;
    await page.mouse.click(m.x + m.width * x, m.y + m.height / 2);
    await page.keyboard.press("c");
    await page.getByLabel("Note", { exact: true }).last().fill(text);
    await page.keyboard.press("Escape");
  }
  await page.getByLabel("Search notes").fill("SNARE");
  await expect(page.getByLabel("Note", { exact: true })).toHaveCount(1);
  await expect(page.getByLabel("Note", { exact: true })).toHaveValue("snare is boxy");
  await page.getByLabel("Search notes").fill("nothing like this");
  await expect(page.getByText("No notes match “nothing like this”.")).toBeVisible();

  // The reference is saved with the session.
  await page.waitForTimeout(800); // debounced save
  await page.reload();
  await page.locator(".recent-open").first().click();
  await expect(page.locator(".ref-name")).toHaveText("Loud Reference", { timeout: 30_000 });
  expect((await engineState(page)).refMatchDb).toBeCloseTo(refMatchDb, 3);
  await page.getByRole("button", { name: "Remove" }).click();
  await expect(page.getByRole("button", { name: /Add a reference/ })).toBeVisible();

  expect(errors).toEqual([]);
});

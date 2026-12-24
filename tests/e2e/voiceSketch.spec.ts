import { test, expect, type Page } from "@playwright/test";
import { openSectionsByDefault, watchErrors } from "./helpers";

test.beforeEach(({ context }) => openSectionsByDefault(context));

test("microphone is allowed on this site only", async ({ request }) => {
  const res = await request.get("/");
  const policy = res.headers()["permissions-policy"] ?? "";
  // Voice sketches need the mic, but only for our own pages. Embedded frames still get nothing.
  expect(policy).toContain("microphone=(self)");
  expect(policy).not.toContain("microphone=()");
  // Opening the mic must not loosen the other locked-down features.
  expect(policy).toContain("geolocation=()");
  // The join box scans QR codes, so our own pages need the camera too.
  expect(policy).toContain("camera=(self)");
});

async function newMusicJournal(page: Page, name: string) {
  await page.getByRole("button", { name: "New journal" }).click();
  await page.getByLabel("Journal name").fill(name);
  await page.getByRole("radio", { name: /^Music/ }).check();
  await page.getByRole("button", { name: "Create journal" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Brief" })).toBeVisible();
}

/** A quick sketch: 240 BPM and one bar, so a pass is about a second. */
async function addQuickSketch(page: Page) {
  await page.getByRole("button", { name: "Add voice sketch" }).click();
  const card = page.getByTestId("voice-sketch");
  await card.getByLabel("BPM").fill("240");
  await card.getByLabel("Bars").fill("1");
  await expect(card.getByLabel("BPM")).toHaveValue("240");
  return card;
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/preview*", (route) => route.fulfill({ json: { unavailable: "test" } }));
});

test("record a layer, then it is still there after a reload", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await newMusicJournal(page, "Hummed");
  const card = await addQuickSketch(page);

  await card.getByRole("button", { name: "Record layer" }).click();
  // First time on this device: the headphones notice comes first.
  await expect(card.getByText("Use headphones, or the earlier layers will bleed into the new one.")).toBeVisible();
  await card.getByRole("button", { name: "OK" }).click();
  await expect(card.getByRole("status")).toHaveText(/Count-in|Recording/);
  await expect(card.getByLabel("Layer name")).toHaveValue("Layer 1", { timeout: 15_000 });
  await expect(card.getByRole("status")).toHaveText("");
  // With a layer, the setup is locked.
  await expect(card.getByLabel("BPM")).toBeDisabled();

  // Second take: no notice this time.
  await card.getByRole("button", { name: "Record layer" }).click();
  await expect(card.getByLabel("Layer name")).toHaveCount(2, { timeout: 15_000 });
  await expect(card.getByLabel("Layer name").nth(1)).toHaveValue("Layer 2");

  await card.getByRole("button", { name: "Mute Layer 1" }).click();
  await expect(card.getByRole("button", { name: "Mute Layer 1" })).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(700); // the journal saves 400 ms after a change
  await page.reload();
  await page.locator(".journal-open").first().click();
  const again = page.getByTestId("voice-sketch");
  await expect(again.getByLabel("Layer name")).toHaveCount(2);
  await expect(again.getByLabel("Layer name").first()).toHaveValue("Layer 1");
  await expect(again.getByRole("button", { name: "Mute Layer 1" })).toHaveAttribute("aria-pressed", "true");

  // The saved audio plays back (the player loads both layers and the loop starts).
  await again.getByRole("button", { name: "Play" }).click();
  await expect(again.getByRole("button", { name: "Stop playing" })).toBeVisible();
  await again.getByRole("button", { name: "Stop playing" }).click();

  // Deleting a layer asks first, then removes it.
  page.once("dialog", (d) => void d.accept());
  await again.getByRole("button", { name: "Delete Layer 2" }).click();
  await expect(again.getByLabel("Layer name")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("the click can be turned off at any time, and the length stays the bar length", async ({ page }) => {
  await page.goto("/");
  await newMusicJournal(page, "Click toggle");
  await page.evaluate(() => localStorage.setItem("voiceSketchHeadphonesSeen", "1"));
  const card = await addQuickSketch(page);
  await expect(card.getByTestId("sketch-length")).toContainText("1 bar at 240 BPM, 1.0 s");
  await card.getByRole("button", { name: "Record layer" }).click();
  await expect(card.getByLabel("Layer name")).toHaveValue("Layer 1", { timeout: 15_000 });

  // With a layer, BPM and bars are locked but the click is not.
  await expect(card.getByLabel("BPM")).toBeDisabled();
  await expect(card.getByLabel("Bars")).toBeDisabled();
  await expect(card.getByLabel("Click")).toBeEnabled();
  await card.getByLabel("Click").uncheck();
  await expect(card.getByTestId("sketch-length")).toContainText("1 bar at 240 BPM, 1.0 s");

  // A click-off take is still exactly one bar long.
  await card.getByRole("button", { name: "Record layer" }).click();
  await expect(card.getByLabel("Layer name")).toHaveCount(2, { timeout: 15_000 });
  const layers = await storedLayers(page);
  expect(layers).toHaveLength(2);
  for (const l of layers) expect(l.frames).toBe(l.sampleRate);
});

test("notes are kept, and a new card copies the last card's tempo and can be moved", async ({ page }) => {
  await page.goto("/");
  await newMusicJournal(page, "Sections");
  await page.getByRole("button", { name: "Add voice sketch" }).click();
  const first = page.getByTestId("voice-sketch").first();
  await first.getByLabel("Sketch name").fill("Verse");
  await first.getByLabel("Notes").fill("Low and breathy");
  await first.getByLabel("BPM").fill("100");
  await first.getByLabel("Click").uncheck();
  await expect(first.getByLabel("BPM")).toHaveValue("100");

  await page.getByRole("button", { name: "Add voice sketch" }).click();
  const second = page.getByTestId("voice-sketch").nth(1);
  await expect(second.getByLabel("BPM")).toHaveValue("100");
  await expect(second.getByLabel("Click")).not.toBeChecked();
  await second.getByLabel("Sketch name").fill("Chorus");

  await expect(first.getByRole("button", { name: "Move Verse up" })).toBeDisabled();
  await second.getByRole("button", { name: "Move Chorus up" }).click();
  await expect(page.getByTestId("voice-sketch").first().getByLabel("Sketch name")).toHaveValue("Chorus");

  await page.waitForTimeout(700); // the journal saves 400 ms after a change
  await page.reload();
  await page.locator(".journal-open").first().click();
  const cards = page.getByTestId("voice-sketch");
  await expect(cards.first().getByLabel("Sketch name")).toHaveValue("Chorus");
  await expect(cards.nth(1).getByLabel("Notes")).toHaveValue("Low and breathy");
});

/** Start a recording on a fresh quick sketch and wait until the mic is open and recording. */
async function startRecording(page: Page, name: string) {
  await page.goto("/");
  await newMusicJournal(page, name);
  await page.evaluate(() => localStorage.setItem("voiceSketchHeadphonesSeen", "1"));
  const card = await addQuickSketch(page);
  await card.getByRole("button", { name: "Record layer" }).click();
  await expect(card.getByRole("status")).toHaveText("Recording", { timeout: 10_000 });
  return card;
}

test.describe("a take cut short is still saved", () => {
  test("the microphone stops by itself", async ({ page }) => {
    // Keep hold of every stream the app opens, so the test can end its track the way a phone call or an unplugged mic would.
    await page.addInitScript(() => {
      const w = window as unknown as { __streams: MediaStream[] };
      w.__streams = [];
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (c) => {
        const s = await real(c);
        w.__streams.push(s);
        return s;
      };
    });
    const card = await startRecording(page, "Mic lost");
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const w = window as unknown as { __streams: MediaStream[] };
      for (const t of w.__streams.flatMap((s) => s.getTracks())) {
        t.stop();
        t.dispatchEvent(new Event("ended")); // stop() doesn't fire "ended" by itself
      }
    });
    await expect(card.getByLabel("Layer name")).toHaveValue("Layer 1 (cut short)", { timeout: 10_000 });
    await expect(card.getByRole("status")).toHaveText("");
  });

  test("the page is hidden or closed", async ({ page }) => {
    const card = await startRecording(page, "Page hidden");
    await page.waitForTimeout(300);
    await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
    await expect(card.getByLabel("Layer name")).toHaveValue("Layer 1 (cut short)", { timeout: 10_000 });
  });

  test("leaving the journal mid-take keeps the layer", async ({ page }) => {
    await startRecording(page, "Left early");
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: "← Library" }).click();
    await expect(page.locator(".journal-open").first()).toBeVisible();
    await page.waitForTimeout(2000); // the layer is saved just after the card has gone
    await page.locator(".journal-open").first().click();
    await expect(page.getByTestId("voice-sketch").getByLabel("Layer name")).toHaveValue("Layer 1 (cut short)");
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test("the voice sketch card fits 375 px and its controls are tappable", async ({ page }) => {
    await page.goto("/");
    await newMusicJournal(page, "Phone sketch");
    await page.evaluate(() => localStorage.setItem("voiceSketchHeadphonesSeen", "1"));
    const card = await addQuickSketch(page);
    await card.getByRole("button", { name: "Record layer" }).click();
    await expect(card.getByLabel("Layer name")).toHaveValue("Layer 1", { timeout: 15_000 });

    const problems = await page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      const out: string[] = [];
      if (document.documentElement.scrollWidth > w) out.push(`page scrollWidth ${document.documentElement.scrollWidth} > ${w}`);
      const card = document.querySelector('[data-testid="voice-sketch"]')!;
      for (const el of card.querySelectorAll("*")) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.right > w + 1 || r.left < -1)) out.push(`${el.tagName} ${Math.round(r.left)}..${Math.round(r.right)}`);
      }
      for (const el of card.querySelectorAll("button, input:not([type=checkbox]), textarea")) {
        const r = el.getBoundingClientRect();
        if (r.width === 0) continue;
        if (r.height < 32 || r.width < 32) out.push(`${el.tagName} ${(el as HTMLElement).ariaLabel ?? el.textContent} ${Math.round(r.width)}x${Math.round(r.height)}`);
      }
      return out;
    });
    expect(problems).toEqual([]);
  });
});

// ---- Two layers, the mic, deleting, drafts and offline (Task 8) ----

/** Remember every mic track the app is given, so a test can check none is left running. */
async function spyOnMic(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __tracks: MediaStreamTrack[] };
    w.__tracks = [];
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (c) => {
      const s = await real(c);
      w.__tracks.push(...s.getTracks());
      return s;
    };
  });
}
const trackStates = (page: Page) => page.evaluate(() => (window as unknown as { __tracks: MediaStreamTrack[] }).__tracks.map((t) => t.readyState));

async function freshQuickSketch(page: Page, name: string) {
  await page.goto("/");
  await newMusicJournal(page, name);
  await page.evaluate(() => localStorage.setItem("voiceSketchHeadphonesSeen", "1"));
  return addQuickSketch(page);
}

/** Record until the card holds `count` layers. */
async function recordUntil(card: ReturnType<Page["getByTestId"]>, count: number) {
  await card.getByRole("button", { name: "Record layer" }).click();
  await expect(card.getByLabel("Layer name")).toHaveCount(count, { timeout: 15_000 });
  await expect(card.getByRole("status")).toHaveText("");
}

type StoredLayer = { key: string; bytes: number; channels: number; bits: number; sampleRate: number; frames: number; peak: number };
/** Every sketch layer file in IndexedDB, read straight from the app's database. */
function storedLayers(page: Page): Promise<StoredLayer[]> {
  return page.evaluate(
    () =>
      new Promise<StoredLayer[]>((resolve, reject) => {
        const open = indexedDB.open("stem-notes");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const store = db.transaction("files").objectStore("files");
          const keys = store.getAllKeys();
          const vals = store.getAll();
          vals.onsuccess = async () => {
            const out: StoredLayer[] = [];
            const ks = keys.result as string[];
            for (let i = 0; i < ks.length; i++) {
              if (!ks[i].includes("/sketch/")) continue;
              const buf = await (vals.result[i] as Blob).arrayBuffer();
              const v = new DataView(buf);
              const frames = v.getUint32(40, true) / 2;
              let peak = 0;
              for (let f = 0; f < frames; f++) peak = Math.max(peak, Math.abs(v.getInt16(44 + f * 2, true)) / 32768);
              out.push({ key: ks[i], bytes: buf.byteLength, channels: v.getUint16(22, true), bits: v.getUint16(34, true), sampleRate: v.getUint32(24, true), frames, peak });
            }
            db.close();
            resolve(out);
          };
        };
      }),
  );
}

test("two layers are both exactly one loop long, not silent, and start on the same clock time", async ({ page }) => {
  const errors = watchErrors(page);
  // The engine only publishes its debug hook in a production build when this is set.
  await page.addInitScript(() => localStorage.setItem("stemNotesDebug", "1"));
  const card = await freshQuickSketch(page, "Two layers");
  await recordUntil(card, 1);
  await recordUntil(card, 2);

  const layers = await storedLayers(page);
  expect(layers).toHaveLength(2);
  for (const l of layers) {
    expect(l.channels).toBe(1);
    expect(l.bits).toBe(16);
    // 240 BPM, one bar: 4 beats of 0.25 s is exactly 1 s.
    expect(l.frames).toBe(l.sampleRate);
    expect(l.bytes).toBe(44 + l.frames * 2);
    expect(l.peak).toBeGreaterThan(0.01); // the fake mic beeps, so a take is never silence
  }

  await card.getByRole("button", { name: "Play" }).click();
  await expect(card.getByRole("button", { name: "Stop playing" })).toBeVisible();
  const starts = await page.evaluate(() => [...window.__stemNotesSketchEngine!.lastStartTimes.entries()]);
  expect(starts).toHaveLength(2);
  expect(starts[0][1]).toBe(starts[1][1]); // exactly equal: one clock time for every lane
  const ids = await page.evaluate(
    () => new Promise<string[]>((res) => {
      const o = indexedDB.open("stem-notes");
      o.onsuccess = () => {
        const g = o.result.transaction("journals").objectStore("journals").getAll();
        g.onsuccess = () => { res((g.result[0].sketches[0].layers as { id: string }[]).map((l) => l.id)); o.result.close(); };
      };
    }),
  );
  expect(starts.map((s) => s[0]).sort()).toEqual([...ids].sort());
  expect(errors).toEqual([]);
});

test("the microphone is never left on", async ({ page }) => {
  await spyOnMic(page);
  const card = await freshQuickSketch(page, "Mic off");
  await recordUntil(card, 1);
  let states = await trackStates(page);
  expect(states.length).toBeGreaterThan(0);
  expect(states.every((s) => s === "ended")).toBe(true);

  // Stop in the middle of a take.
  await card.getByRole("button", { name: "Record layer" }).click();
  await expect(card.getByRole("status")).toHaveText("Recording", { timeout: 10_000 });
  await page.waitForTimeout(300);
  await card.getByRole("button", { name: "Stop" }).click();
  await expect(card.getByLabel("Layer name")).toHaveCount(2, { timeout: 15_000 });
  await expect(card.getByRole("status")).toHaveText("");
  states = await trackStates(page);
  expect(states).toHaveLength(2);
  expect(states.every((s) => s === "ended")).toBe(true);
});

test("Stop during the count-in saves nothing and leaves the mic off", async ({ page }) => {
  await spyOnMic(page);
  const card = await freshQuickSketch(page, "Count-in stop");
  await card.getByRole("button", { name: "Record layer" }).click();
  await expect(card.getByRole("status")).toHaveText(/Count-in/, { timeout: 10_000 });
  await card.getByRole("button", { name: "Stop" }).click();
  await expect(card.getByRole("button", { name: "Record layer" })).toBeVisible({ timeout: 10_000 });
  await expect(card.getByRole("status")).toHaveText("");
  await expect(card.getByRole("alert")).toHaveCount(0);
  await expect(card.getByLabel("Layer name")).toHaveCount(0);
  await expect(card.getByLabel("BPM")).toBeEnabled();
  expect(await storedLayers(page)).toHaveLength(0);
  const states = await trackStates(page);
  expect(states.length).toBeGreaterThan(0);
  expect(states.every((s) => s === "ended")).toBe(true);
});

test("a number counts down during the count-in, with the click on or off", async ({ page }) => {
  const card = await freshQuickSketch(page, "Countdown");
  const status = card.getByRole("status");
  // Click on: beats left. A bar at 240 BPM is about a second, so poll fast enough to catch it.
  await card.getByRole("button", { name: "Record layer" }).click();
  await expect(status).toHaveText(/^Count-in [1-4]$/, { timeout: 10_000 });
  await expect(status).toHaveText("Recording", { timeout: 10_000 });
  await expect(card.getByLabel("Layer name")).toHaveCount(1, { timeout: 15_000 });

  // Click off: the wait is silent but still counted (in seconds). Use a slow, long bar so a whole second is left to see.
  await page.getByRole("button", { name: "Add voice sketch" }).click();
  const second = page.getByTestId("voice-sketch").nth(1);
  await second.getByLabel("BPM").fill("60");
  await second.getByLabel("Click").uncheck();
  await second.getByRole("button", { name: "Record layer" }).click();
  await expect(second.getByRole("status")).toHaveText(/^Count-in [1-9]$/, { timeout: 10_000 });
  await second.getByRole("button", { name: "Stop" }).click();
  await expect(second.getByLabel("Layer name")).toHaveCount(0);
});

test("deleting a layer removes its audio and leaves the other one", async ({ page }) => {
  const card = await freshQuickSketch(page, "Delete one");
  await recordUntil(card, 1);
  await recordUntil(card, 2);
  const before = await storedLayers(page);
  expect(before).toHaveLength(2);

  // Mute and solo are plain toggles that persist on the layer.
  await card.getByRole("button", { name: "Solo Layer 2" }).click();
  await expect(card.getByRole("button", { name: "Solo Layer 2" })).toHaveAttribute("aria-pressed", "true");
  await card.getByRole("button", { name: "Solo Layer 2" }).click();
  await expect(card.getByRole("button", { name: "Solo Layer 2" })).toHaveAttribute("aria-pressed", "false");

  page.once("dialog", (d) => void d.accept());
  await card.getByRole("button", { name: "Delete Layer 1" }).click();
  await expect(card.getByLabel("Layer name")).toHaveCount(1);
  await expect(card.getByLabel("Layer name")).toHaveValue("Layer 2");
  const after = await storedLayers(page);
  expect(after).toHaveLength(1); // no orphan left behind
  expect(before.map((l) => l.key)).toContain(after[0].key);
  // Unlocked? No: one layer is still there, so the setup stays fixed.
  await expect(card.getByLabel("BPM")).toBeDisabled();
});

test("the card has no nudge box and no 'Use as draft' button", async ({ page }) => {
  const card = await freshQuickSketch(page, "Plain card");
  await recordUntil(card, 1);
  await expect(card.getByLabel(/Nudge/)).toHaveCount(0);
  await expect(card.getByRole("button", { name: "Use as draft" })).toHaveCount(0);
  // Mute and solo are still plain toggles.
  await card.getByRole("button", { name: "Mute Layer 1" }).click();
  await expect(card.getByRole("button", { name: "Mute Layer 1" })).toHaveAttribute("aria-pressed", "true");
});

test("offline: a layer can still be recorded once the app is cached", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.waitForFunction(async () => {
    for (const n of await caches.keys()) if ((await (await caches.open(n)).keys()).length > 5) return true;
    return false;
  });
  await newMusicJournal(page, "Offline sketch");
  await page.evaluate(() => localStorage.setItem("voiceSketchHeadphonesSeen", "1"));
  await page.goto("/");
  await expect(page.locator(".journal-open").first()).toContainText("Offline sketch");

  await context.setOffline(true);
  await page.reload();
  await page.locator(".journal-open").first().click();
  const card = await addQuickSketch(page);
  await recordUntil(card, 1);
  expect(await storedLayers(page)).toHaveLength(1);
  await context.setOffline(false);
});

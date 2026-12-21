import { test, expect, type Page } from "@playwright/test";
import { watchErrors } from "./helpers";

test("microphone is allowed on this site only", async ({ request }) => {
  const res = await request.get("/");
  const policy = res.headers()["permissions-policy"] ?? "";
  // Voice sketches need the mic, but only for our own pages. Embedded frames still get nothing.
  expect(policy).toContain("microphone=(self)");
  expect(policy).not.toContain("microphone=()");
  // Opening the mic must not loosen the other locked-down features.
  expect(policy).toContain("geolocation=()");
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

test("click off: Record then Stop sets the loop length", async ({ page }) => {
  await page.goto("/");
  await newMusicJournal(page, "Free time");
  await page.evaluate(() => localStorage.setItem("voiceSketchHeadphonesSeen", "1"));
  await page.getByRole("button", { name: "Add voice sketch" }).click();
  const card = page.getByTestId("voice-sketch");
  await card.getByLabel("Click").uncheck();
  await card.getByRole("button", { name: "Record layer" }).click();
  await expect(card.getByRole("status")).toHaveText("Recording");
  await page.waitForTimeout(1200);
  await card.getByRole("button", { name: "Stop" }).click();
  await expect(card.getByLabel("Layer name")).toHaveValue("Layer 1", { timeout: 10_000 });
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

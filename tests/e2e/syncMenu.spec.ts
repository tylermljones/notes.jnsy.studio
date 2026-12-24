import { test, expect, type Page } from "@playwright/test";
import { openSectionsByDefault, watchErrors } from "./helpers";

test.beforeEach(({ context }) => openSectionsByDefault(context));

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function prep(page: Page) {
  await page.addInitScript(() => localStorage.setItem("stemNotes.livePollMs", "500"));
  await page.route("**/api/preview*", (route) => route.fulfill({ json: { unavailable: "test" } }));
}

test("turn sync on in the menu, join from the link on a second device, then stop", async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  await openSectionsByDefault(ctxA);
  await openSectionsByDefault(ctxB);
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  const errors = [a, b].map(watchErrors);
  await prep(a);
  await prep(b);

  await a.goto("/");
  await a.getByRole("button", { name: "New journal" }).click();
  await a.getByLabel("Journal name").fill("Menu journal");
  await a.getByRole("button", { name: "Create journal" }).click();
  // An asset with a file: it can't travel, so the other device must say so.
  await a.locator("#stage-assets").getByRole("button", { name: "Add asset" }).click();
  await a.locator("#stage-assets").getByLabel("Asset name").first().fill("Hero photo");
  await a.locator("#stage-assets").getByTestId("asset-file-input").first().setInputFiles({ name: "hero.png", mimeType: "image/png", buffer: PNG });
  await expect(a.locator("#stage-assets").getByText("hero.png")).toBeVisible();
  await a.waitForTimeout(800); // debounced save
  await a.goto("/");

  await a.getByRole("button", { name: "Sync my journals" }).click();
  await expect(a.getByTestId("sync-status")).toContainText("Synced", { timeout: 15_000 });
  const link = await a.getByLabel("Private sync link").inputValue();
  expect(link).toContain("#sync=");
  await expect(a.getByTestId("sync-qr")).toBeVisible();

  // Opening the link only asks. Nothing is joined until the person agrees.
  await b.goto(link);
  await expect(b.getByRole("region", { name: "Join journal sync" })).toBeVisible();
  await b.waitForTimeout(1500);
  await expect(b.locator(".journal-open")).toHaveCount(0);

  await b.getByRole("button", { name: "Join sync" }).click();
  await expect(b.locator(".journal-open").first()).toContainText("Menu journal", { timeout: 15_000 });
  await expect(b.getByRole("region", { name: "Join journal sync" })).toHaveCount(0);
  expect(b.url()).not.toContain("sync=");
  await expect(b.getByTestId("sync-status")).toContainText("Synced", { timeout: 15_000 });

  await b.locator(".journal-open").first().click();
  await expect(b.locator("#stage-assets").getByText("File is on your other device")).toBeVisible();
  await b.goto("/");

  // Stopping on A deletes the server copy; B notices and says so.
  a.once("dialog", (d) => void d.accept());
  await a.getByRole("button", { name: "Stop sync" }).click();
  await expect(a.getByRole("button", { name: "Sync my journals" })).toBeVisible({ timeout: 15_000 });
  await expect(a.getByTestId("sync-qr")).toHaveCount(0);
  await expect(b.getByText(/Sync was stopped/)).toBeVisible({ timeout: 15_000 });
  // Journals stay on both devices.
  await expect(a.locator(".journal-open").first()).toContainText("Menu journal");
  await expect(b.locator(".journal-open").first()).toContainText("Menu journal");

  const expected = (m: string) => m.includes("404") || m.includes("410") || m.includes("ERR_");
  for (const e of errors) expect(e.filter((m) => !expected(m))).toEqual([]);
  await ctxA.close();
  await ctxB.close();
});

test("once synced the status stays put between polls, and the box can be hidden and shown", async ({ page }) => {
  await prep(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Sync my journals" }).click();
  const pill = page.getByTestId("sync-status");
  await expect(pill).toContainText("Synced", { timeout: 15_000 });

  // Polls run every 500 ms here. Watch for 3 s: the pill must never flip back to "Syncing…".
  await pill.evaluate((el) => {
    (window as unknown as { seen: string[] }).seen = [];
    new MutationObserver(() => (window as unknown as { seen: string[] }).seen.push(el.textContent ?? "")).observe(el, { childList: true, characterData: true, subtree: true });
  });
  await page.waitForTimeout(3000);
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual([]);

  // Hide keeps sync running and survives a reload.
  await page.getByRole("button", { name: "Hide" }).click();
  await expect(page.getByRole("region", { name: "Sync menu" })).toHaveCount(0);
  await expect(page.getByText("Journal sync is on.")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Show sync" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Sync menu" })).toHaveCount(0);

  await page.getByRole("button", { name: "Show sync" }).click();
  await expect(page.getByRole("region", { name: "Sync menu" })).toBeVisible();
  await expect(page.getByTestId("sync-status")).toContainText("Synced", { timeout: 15_000 });

  // Clean up the server copy.
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Stop sync" }).click();
  await expect(page.getByRole("button", { name: "Sync my journals" })).toBeVisible({ timeout: 15_000 });
});

test("'Not now' leaves a sync link alone", async ({ page }) => {
  await prep(page);
  const key = "A".repeat(43);
  const puts: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/sync/")) puts.push(r.method());
  });
  await page.goto(`/#sync=${key}`);
  await expect(page.getByRole("region", { name: "Join journal sync" })).toBeVisible();
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(page.getByRole("region", { name: "Join journal sync" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sync my journals" })).toBeVisible();
  expect(page.url()).not.toContain("sync=");
  expect(puts).toEqual([]);
});

test("joining a link that has nothing stored is refused and sends nothing", async ({ page }) => {
  await prep(page);
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/sync/") && r.method() !== "GET") writes.push(r.method());
  });
  await page.goto(`/#sync=${"B".repeat(43)}`);
  await page.getByRole("button", { name: "Join sync" }).click();
  await expect(page.getByText(/Nothing is stored for this sync link/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Sync my journals" })).toBeVisible();
  expect(writes).toEqual([]);
});

test("join screen: a pasted link asks first, a bad one is refused, and nothing is sent until Join", async ({ page }) => {
  await prep(page);
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/sync/") && r.method() !== "GET") writes.push(r.method());
  });
  await page.goto("/");
  const box = page.getByRole("region", { name: "Join sync from another device" });
  await expect(box).toBeVisible();
  await expect(box.getByRole("button", { name: "Join with link" })).toBeDisabled();

  await box.getByLabel("Sync link to join").fill("https://example.com/not-a-sync-link");
  await box.getByRole("button", { name: "Join with link" }).click();
  await expect(box.getByRole("alert")).toContainText("doesn't look like a sync link");
  await expect(page.getByRole("region", { name: "Join journal sync" })).toHaveCount(0);

  await box.getByLabel("Sync link to join").fill(`  https://notes.example/#sync=${"C".repeat(43)}  `);
  await box.getByRole("button", { name: "Join with link" }).click();
  await expect(page.getByRole("region", { name: "Join journal sync" })).toBeVisible();
  // Same confirm step as an opened link: a link with nothing stored is still refused.
  await page.getByRole("button", { name: "Join sync" }).click();
  await expect(page.getByText(/Nothing is stored for this sync link/)).toBeVisible();
  expect(writes).toEqual([]);
});

test("join screen: the camera opens and closes, and the panel goes once sync is on", async ({ browser }) => {
  const ctx = await browser.newContext({ permissions: ["camera"] });
  const page = await ctx.newPage();
  await prep(page);
  await page.goto("/");
  const box = page.getByRole("region", { name: "Join sync from another device" });
  await box.getByRole("button", { name: "Scan QR code" }).click();
  await expect(box.getByTestId("join-video")).toBeVisible();
  // The box shows before the camera answers, so wait for real frames: a blocked camera has none.
  await expect.poll(() => box.getByTestId("join-video").evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
  await expect(box.getByText("Point the camera at the QR code")).toBeVisible();
  await box.getByRole("button", { name: "Close camera" }).click();
  await expect(box.getByTestId("join-video")).toHaveCount(0);

  await page.getByRole("button", { name: "Sync my journals" }).click();
  await expect(page.getByTestId("sync-status")).toContainText("Synced", { timeout: 15_000 });
  await expect(box).toHaveCount(0);
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Stop sync" }).click();
  await expect(page.getByRole("button", { name: "Sync my journals" })).toBeVisible({ timeout: 15_000 });
  await ctx.close();
});

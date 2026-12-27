import { test, expect, type Page } from "@playwright/test";
import { dropFiles, openSectionsByDefault, SONG } from "./helpers";

test.beforeEach(({ context }) => openSectionsByDefault(context));

async function newSoftwareJournal(page: Page, name: string) {
  await page.getByRole("button", { name: "New journal" }).click();
  await page.getByLabel("Journal name").fill(name);
  await page.getByRole("radio", { name: /^Software/ }).check();
  await page.getByRole("button", { name: "Create journal" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Brief" })).toBeVisible();
}

async function songWithANote(page: Page) {
  await page.goto("/");
  await dropFiles(page, [SONG]);
  const lane = page.locator('.wave-area[data-lane="mix"]');
  await expect(lane).toBeVisible({ timeout: 30_000 });
  await lane.click();
  await page.keyboard.press("c");
}

test("adding the first draft keeps audit notes already written", async ({ page }) => {
  await page.goto("/");
  await newSoftwareJournal(page, "App");
  const audit = page.locator("#stage-audit");
  await audit.getByRole("button", { name: "Add audit note" }).click();
  await audit.getByLabel("Audit note 1", { exact: true }).fill("Onboarding is too long");
  await page.locator("#stage-draft").getByTestId("draft-file-input").setInputFiles({ name: "build.zip", mimeType: "application/zip", buffer: Buffer.from("zip") });
  await expect(page.locator("#stage-draft").getByText("build.zip")).toBeVisible();
  await expect(audit.getByLabel("Audit note 1", { exact: true })).toHaveValue("Onboarding is too long");
});

test("a note typed just before leaving the audio audit is saved", async ({ page }) => {
  await songWithANote(page);
  await page.waitForTimeout(800);
  // Type and leave at once, well inside the save delay.
  await page.getByLabel("Note", { exact: true }).fill("kick is late");
  await page.getByRole("button", { name: "← Library" }).click();
  await page.getByRole("button", { name: /song/i }).first().click();
  await expect(page.getByLabel("Note", { exact: true })).toHaveValue("kick is late", { timeout: 30_000 });
});

test("a live link that couldn't be stopped is not reported as stopped", async ({ page }) => {
  await songWithANote(page);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Share & export" }).click();
  const panel = page.getByRole("dialog", { name: "Share and export notes" });
  await panel.getByRole("button", { name: "Start live link" }).click();
  await expect(page.getByTestId("live-status")).toHaveText("Live · synced");
  const link = await panel.getByLabel("Live link").inputValue();
  await page.route("**/api/live/**", (route) => (route.request().method() === "DELETE" ? route.abort() : route.continue()));
  page.once("dialog", (d) => void d.accept());
  await panel.getByRole("button", { name: "Stop sharing" }).click();
  await expect(panel.getByText("Couldn't stop the live link")).toBeVisible();
  await expect(panel.getByLabel("Live link")).toHaveValue(link);
});

test("an uploaded file can't run as a page of this site", async ({ page, context }) => {
  await page.goto("/");
  await newSoftwareJournal(page, "App");
  const script = "<script>localStorage.setItem('ran','yes')</script>";
  await page.locator("#stage-draft").getByTestId("draft-file-input").setInputFiles({ name: "page.html", mimeType: "text/html", buffer: Buffer.from(script) });
  await page.locator("#stage-release").getByRole("button", { name: "Draft", exact: true }).click();
  await page.locator("#stage-release").getByTestId("release-file-input").setInputFiles({
    name: "drawing.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${script}</svg>`),
  });
  const file = page.locator("#stage-release").getByRole("link", { name: /page\.html/ });
  const picture = page.locator("#stage-release img.release-img, #stage-release .taste-card img").first();
  await expect(picture).toBeVisible();
  expect(await picture.evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth))).toBe(10);
  // What "open in new tab" would do with each.
  for (const url of [await file.getAttribute("href"), await picture.getAttribute("src")]) {
    const opened = await context.newPage();
    await opened.goto("/icon.svg");
    await opened.evaluate((u) => window.location.assign(u!), url).catch(() => undefined);
    await opened.waitForTimeout(1000);
    await opened.close();
  }
  expect(await page.evaluate(() => localStorage.getItem("ran"))).toBeNull();
});

test("stopping sync in one tab is not undone by another", async ({ page, context }) => {
  await context.addInitScript(() => localStorage.setItem("stemNotes.livePollMs", "500"));
  await page.goto("/");
  await newSoftwareJournal(page, "App");
  await page.getByRole("button", { name: "← Library" }).click();
  await page.getByRole("button", { name: "Sync my journals" }).click();
  await expect(page.getByLabel("Private sync link")).toBeVisible();
  const second = await context.newPage();
  await second.goto("/");
  await expect(second.getByLabel("Private sync link")).toBeVisible();
  // Let the second tab finish a cycle, so it's plainly running.
  await second.waitForTimeout(1500);

  const puts: string[] = [];
  second.on("request", (r) => {
    if (r.url().includes("/api/sync/") && r.method() === "PUT") puts.push(r.url());
  });
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Stop sync" }).click();
  await expect(page.getByRole("button", { name: "Sync my journals" })).toBeVisible();

  await second.bringToFront();
  await expect(second.getByRole("button", { name: "Sync my journals" })).toBeVisible({ timeout: 10_000 });
  expect(puts).toEqual([]);
});

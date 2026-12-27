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

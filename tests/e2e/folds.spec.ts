import { test, expect } from "@playwright/test";
import { SONG } from "./helpers";

// No openSectionsByDefault here: this file tests the real default, where every section starts folded.

async function newJournal(page: import("@playwright/test").Page, name: string) {
  await page.getByRole("button", { name: "New journal" }).click();
  await page.getByLabel("Journal name").fill(name);
  await page.getByRole("button", { name: "Create journal" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Brief" })).toBeVisible();
}

const HEADINGS = ["1 Moodboard", "2 Asset creation", "Brief", "3 Assemble draft", "4 Critical audit", "5 Tighten up", "6 Release and reflect"];
const toggle = (page: import("@playwright/test").Page, name: string) => page.getByRole("button", { name, exact: true });

test("a new journal starts with every section folded", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "Tidy");
  for (const name of HEADINGS) await expect(toggle(page, name)).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByLabel("The idea")).toBeHidden();
});

test("sections open and fold again, keeping what was typed", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "Fold me");
  await toggle(page, "Brief").click();
  await expect(toggle(page, "Brief")).toHaveAttribute("aria-expanded", "true");
  await page.getByLabel("The idea").fill("kept while folded");

  await toggle(page, "Brief").click();
  await expect(page.getByLabel("The idea")).toBeHidden();
  await toggle(page, "Brief").click();
  await expect(page.getByLabel("The idea")).toHaveValue("kept while folded");
  // Other sections are untouched.
  await expect(page.locator("#stage-taste .stage-content")).toBeHidden();

  // What was opened is remembered when the journal is reopened.
  await toggle(page, "1 Moodboard").click();
  await page.waitForTimeout(800); // debounced save
  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(toggle(page, "1 Moodboard")).toHaveAttribute("aria-expanded", "true");
  await expect(toggle(page, "Brief")).toHaveAttribute("aria-expanded", "true");
  await expect(toggle(page, "2 Asset creation")).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByLabel("The idea")).toHaveValue("kept while folded");
});

test("a link in the side list opens the section it jumps to", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "Jump");
  await page.getByRole("navigation", { name: "Stages" }).getByRole("link", { name: /Tighten up/ }).click();
  await expect(toggle(page, "5 Tighten up")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#stage-tighten .stage-content")).toBeVisible();
});

test("text boxes are full height when a folded section is opened", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "Roomy");
  await toggle(page, "Brief").click();
  const idea = page.getByLabel("The idea");
  const height = () => idea.evaluate((el) => (el as HTMLTextAreaElement).clientHeight);
  const hidden = () => idea.evaluate((el) => el.scrollHeight - el.clientHeight);
  // An empty box keeps its three rows.
  await expect.poll(height).toBeGreaterThan(60);

  await idea.fill("one\ntwo\nthree\nfour\nfive\nsix\nseven\neight");
  await toggle(page, "Brief").click(); // fold, so the box is hidden when the journal reopens
  await page.waitForTimeout(800); // debounced save
  await page.reload();
  await page.locator(".journal-open").first().click();
  await toggle(page, "Brief").click();
  await expect(idea).toHaveValue(/eight/);
  await expect.poll(hidden).toBeLessThanOrEqual(2); // the 2px border, which only eats padding
  await expect.poll(height).toBeGreaterThan(150);
});

test("audit listening notes are full height when the folded section is opened", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "Listen");
  await toggle(page, "3 Assemble draft").click();
  await page.locator("#stage-draft").getByTestId("draft-file-input").setInputFiles({ name: SONG.name, mimeType: "audio/wav", buffer: SONG.data });
  await toggle(page, "4 Critical audit").click();
  const lane = page.locator('#stage-audit .wave-area[data-lane="mix"]');
  await expect(lane).toBeVisible({ timeout: 30_000 });
  await lane.scrollIntoViewIfNeeded();
  const box = (await lane.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
  await page.keyboard.press("c");
  const note = page.locator("#stage-audit").getByLabel("Note", { exact: true });
  await note.fill("intro drags");
  await toggle(page, "4 Critical audit").click();
  await page.waitForTimeout(800); // debounced save
  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(note).toHaveValue("intro drags", { timeout: 30_000 }); // loaded while still folded
  await toggle(page, "4 Critical audit").click();
  await expect.poll(() => note.evaluate((el) => el.clientHeight)).toBeGreaterThan(16);
});

test("sections can be dragged into a new order, which is remembered", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "Shuffle");
  const headings = page.locator("main.journal h2.stage-title");
  const centre = async (name: string) => {
    const box = (await page.getByRole("button", { name }).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2] as const;
  };
  const from = await centre("Move Brief");
  const to = await centre("Move Moodboard");
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 10 });
  await page.mouse.up();
  await expect(headings).toHaveText(["Brief", "1 Moodboard", "2 Asset creation", "3 Assemble draft", "4 Critical audit", "5 Tighten up", "6 Release and reflect"]);
  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(headings.first()).toHaveText("Brief");

  // The keyboard works too: pick up, move, drop.
  await page.getByRole("button", { name: "Move Brief" }).focus();
  await page.keyboard.press("Space");
  await page.waitForTimeout(200);
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(200);
  await page.keyboard.press("Space");
  await expect(headings.nth(1)).toHaveText("Brief");
});

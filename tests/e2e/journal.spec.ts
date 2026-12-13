import { test, expect, type Page } from "@playwright/test";
import { watchErrors } from "./helpers";

export async function newJournal(page: Page, name: string, type: "Music" | "Software" | "Visual" | "Something else" = "Music") {
  await page.getByRole("button", { name: "New journal" }).click();
  await page.getByLabel("Journal name").fill(name);
  await page.getByRole("radio", { name: new RegExp(`^${type}`) }).check();
  await page.getByRole("button", { name: "Create journal" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Brief" })).toBeVisible();
}

const HEADINGS = ["Brief", "1 Taste shopping", "2 Asset creation", "3 Assemble draft", "4 Critical audit", "5 Tighten up", "6 Release and reflect"];

test("make a journal, fill the brief, and it survives a reload", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await newJournal(page, "Night drive");

  // One page: every section is here together, in order.
  await expect(page.locator("main.journal h2.stage-title")).toHaveText(HEADINGS);
  await expect(page.getByRole("navigation", { name: "Stages" }).getByRole("link")).toHaveText(HEADINGS);

  await page.getByLabel("Inspiration").fill("Empty motorway at 2am");
  await page.getByLabel("The idea").fill("A slow synth piece");
  await page.getByLabel("What I want").fill("Feels like leaving a city");
  // Tighten up is on the same page: no navigation needed.
  await page.getByLabel("Mixdown notes, redirection, changes").fill("Less low end in the intro");

  // The rail jumps to a section.
  await page.getByRole("navigation", { name: "Stages" }).getByRole("link", { name: "5 Tighten up" }).click();
  await expect(page.locator("#stage-tighten")).toBeInViewport();

  await page.waitForTimeout(800); // debounced save
  await page.reload();
  await expect(page.locator(".journal-open").first()).toContainText("Night drive");
  await page.locator(".journal-open").first().click();
  await expect(page.getByLabel("Inspiration")).toHaveValue("Empty motorway at 2am");
  await expect(page.getByLabel("The idea")).toHaveValue("A slow synth piece");
  await expect(page.getByLabel("What I want")).toHaveValue("Feels like leaving a city");
  await expect(page.getByLabel("Mixdown notes, redirection, changes")).toHaveValue("Less low end in the intro");
  expect(errors).toEqual([]);
});

test("changing type keeps the brief", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "App idea");
  await page.getByLabel("The idea").fill("A habit tracker");
  await page.getByRole("radio", { name: /^Software/ }).check();
  await expect(page.getByLabel("The idea")).toHaveValue("A habit tracker");
  await page.waitForTimeout(800);
  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(page.getByRole("radio", { name: /^Software/ })).toBeChecked();
  await expect(page.getByLabel("The idea")).toHaveValue("A habit tracker");
});

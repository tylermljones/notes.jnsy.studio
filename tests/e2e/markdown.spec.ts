import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { openSectionsByDefault, watchErrors } from "./helpers";

test.beforeEach(({ context }) => openSectionsByDefault(context));

const MD = `---
journal: From Markdown
type: software
---

## Brief
### Inspiration
Quiet apps
### Idea
A habit tracker
### What I want
Calm

## Asset creation
- Logo (image): the mark

## Critical audit
- [x] Onboarding is too long

## Tighten up
Cut a screen

## Mystery section
ignored
`;

test.beforeEach(async ({ page }) => {
  await page.route("**/api/preview*", (route) => route.fulfill({ json: { unavailable: "test" } }));
});

test("a Markdown file becomes a new journal, and what couldn't be placed is listed", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Import" })).toBeVisible();
  await page.getByTestId("journal-import-input").setInputFiles({ name: "x.md", mimeType: "text/markdown", buffer: Buffer.from(MD) });
  await expect(page.getByTestId("markdown-notice")).toContainText("Line 23");
  await page.locator(".journal-open", { hasText: "From Markdown" }).click();

  await expect(page.getByLabel("Inspiration")).toHaveValue("Quiet apps");
  await expect(page.getByLabel("The idea")).toHaveValue("A habit tracker");
  await expect(page.getByLabel("What I want")).toHaveValue("Calm");
  await expect(page.locator("#stage-assets").getByLabel("Asset name")).toHaveValue("Logo");
  await expect(page.locator("#stage-assets").getByLabel("Why it's here")).toHaveValue("the mark");
  await expect(page.locator("#stage-audit").getByLabel("Audit note 1", { exact: true })).toHaveValue("Onboarding is too long");
  await expect(page.getByLabel("Code changes and fixes")).toHaveValue("Cut a screen");

  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Download as Markdown" }).click()]);
  expect(dl.suggestedFilename()).toBe("From Markdown.md");
  const text = (await readFile((await dl.path())!)).toString();
  expect(text).toContain("journal: From Markdown");
  expect(text).toContain("- Logo (image): the mark");
  expect(text).toContain("- [x] Onboarding is too long");
  expect(errors).toEqual([]);
});

import { expect, test } from "@playwright/test";
import { watchErrors } from "./helpers";

test("/demo opens a filled-in example, and it survives a reload and the way back", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/demo");
  await expect(page.getByLabel("Journal name")).toHaveValue("jnsy.studio (example)");
  await expect(page.getByText("Show someone using the projects.")).toBeVisible();

  await page.reload();
  await expect(page.getByLabel("Journal name")).toHaveValue("jnsy.studio (example)");

  await page.getByRole("button", { name: "← Library" }).click();
  await expect(page).toHaveURL(/\/$/);
  // Seeded once, however many times it was opened.
  await expect(page.getByText("jnsy.studio (example)")).toHaveCount(1);
  expect(errors).toEqual([]);
});

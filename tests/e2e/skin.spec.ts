import { test, expect } from "@playwright/test";

test.use({ colorScheme: "dark" });

test("light paper skin, even on a dark-mode device", async ({ page }) => {
  await page.goto("/");
  const body = page.locator("body");
  await expect(body).toHaveCSS("background-color", "rgb(244, 243, 239)");
  await expect(body).toHaveCSS("color", "rgb(10, 10, 12)");
  await expect(body).toHaveCSS("font-family", /IBM Plex Sans/i);
  await expect(page.locator("html")).toHaveCSS("color-scheme", "light");
  await expect(page.getByRole("button", { name: "New journal" })).toHaveCSS("border-radius", "0px");
  await expect(page.locator(".sync-part .sync-title").first()).toHaveCSS("font-weight", "700");
});

test("fonts still load offline, and a phone does not scroll sideways", async ({ page, context }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  const families = await page.evaluate(async () => {
    const label = getComputedStyle(document.documentElement).getPropertyValue("--font-label");
    await document.fonts.load(`16px ${label}`);
    await document.fonts.ready;
    return [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family);
  });
  expect(families.join()).toMatch(/Plex/i);
  expect(families.join()).toMatch(/VT323/i);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

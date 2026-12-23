import { test, expect } from "@playwright/test";
import { openSectionsByDefault } from "./helpers";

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

test("blue bar on the start screen and in a journal, with a visible focus ring", async ({ page, context }) => {
  await openSectionsByDefault(context);
  await page.goto("/");
  const bar = page.getByRole("navigation", { name: "Site" });
  const link = bar.getByRole("link", { name: "jnsy.studio", exact: true });
  await expect(bar).toHaveCSS("background-color", "rgb(42, 59, 232)");
  await expect(link).toHaveAttribute("href", "https://jnsy.studio");
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  await expect(link).toHaveCSS("outline-color", "rgb(255, 255, 255)");
});

test("a file dropped on the blue bar does not replace the app", async ({ page }) => {
  await page.goto("/");
  const bar = page.getByRole("navigation", { name: "Site" });
  for (const type of ["dragover", "drop"]) {
    // Polled because the handlers only exist once React has hydrated the page.
    await expect
      .poll(() => bar.evaluate((el, t) => {
        const event = new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() });
        el.dispatchEvent(event);
        return event.defaultPrevented;
      }, type), { message: type })
      .toBe(true);
  }
});

test("timecode labels are decoration only, never part of a heading or button name", async ({ page, context }) => {
  await openSectionsByDefault(context);
  await page.goto("/");
  await page.getByRole("button", { name: "New journal" }).click();
  await page.getByLabel("Journal name").fill("Night drive");
  await page.getByRole("radio", { name: /^Music/ }).check();
  await page.getByRole("button", { name: "Create journal" }).click();

  await expect(page.getByRole("navigation", { name: "Site" })).toBeVisible();
  const brief = page.getByRole("heading", { level: 2, name: /Brief/ });
  await expect(brief).toHaveAccessibleName("Brief");
  await expect(brief).toHaveCSS("font-family", /Plex/);
  await expect(page.locator(".stages .timecode").first()).toHaveAttribute("aria-hidden", "true");

  await page.getByRole("button", { name: "← Library" }).click();
  await expect(page.locator(".journal-open")).toHaveAccessibleName(/^Night drive/);
  const label = page.locator(".journal-items .timecode");
  await expect(label).toHaveAttribute("aria-hidden", "true");
  await expect(label).toHaveText("music");
});

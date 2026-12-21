import fs from "node:fs";
import path from "node:path";
import { test, expect } from "@playwright/test";

test("manifest and icons are served", async ({ request }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.status()).toBe(200);
  const manifest = await res.json();
  expect(manifest.name).toBe("Creative journal, jnsy");
  expect(manifest.display).toBe("standalone");
  expect(manifest.icons.length).toBeGreaterThanOrEqual(3);
  for (const icon of manifest.icons) {
    const r = await request.get(icon.src);
    expect(r.status(), icon.src).toBe(200);
    expect(r.headers()["content-type"], icon.src).toContain("image/");
  }
  const sw = await request.get("/sw.js");
  expect(sw.status()).toBe(200);
  expect(sw.headers()["cache-control"]).toContain("no-cache");
  expect((await request.get("/icon.svg")).status()).toBe(200);
});

// Playwright can't reroute the worker's own update fetch, so change the served file on disk instead and put it back after.
const swFile = path.join(process.cwd(), "public", "sw.js");

test("update prompt waits for Reload", async ({ page }) => {
  const original = fs.readFileSync(swFile, "utf8");
  try {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  // First install claims the page, so wait for a controller before testing an update.
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.evaluate(() => {
    (window as unknown as { __marker: string }).__marker = "still here";
  });
  fs.writeFileSync(swFile, original + "\n// changed\n");
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    await reg!.update();
  });
  const banner = page.getByRole("status").filter({ hasText: "New version ready." });
  await expect(banner).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __marker?: string }).__marker)).toBe("still here");
  await Promise.all([
    page.waitForEvent("load"),
    banner.getByRole("button", { name: "Reload" }).click(),
  ]);
  await expect(page.getByText("New version ready.")).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __marker?: string }).__marker)).toBeUndefined();
  } finally {
    fs.writeFileSync(swFile, original);
  }
});

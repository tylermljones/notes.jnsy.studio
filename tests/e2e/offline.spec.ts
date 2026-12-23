import fs from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { openSectionsByDefault } from "./helpers";

test.beforeEach(({ context }) => openSectionsByDefault(context));

test("manifest and icons are served", async ({ request }) => {
  const res = await request.get("/manifest.webmanifest");
  expect(res.status()).toBe(200);
  const manifest = await res.json();
  expect(manifest.name).toBe("Creative journal, jnsy");
  expect(manifest.display).toBe("standalone");
  expect(manifest.theme_color).toBe("#2a3be8");
  expect(manifest.background_color).toBe("#f4f3ef");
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
  await expect(page.getByRole("status").filter({ hasText: "New version ready." })).toHaveCount(0);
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

test("a second open tab is told to reload once the first has updated", async ({ context }) => {
  const original = fs.readFileSync(swFile, "utf8");
  try {
    const a = await context.newPage();
    await a.goto("/");
    await a.evaluate(() => navigator.serviceWorker.ready);
    await a.waitForFunction(() => !!navigator.serviceWorker.controller);
    const b = await context.newPage();
    await b.goto("/");
    await b.waitForFunction(() => !!navigator.serviceWorker.controller);
    fs.writeFileSync(swFile, original + "\n// changed again\n");
    for (const p of [a, b]) {
      await p.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration();
        await reg!.update();
      });
      await expect(p.getByRole("status").filter({ hasText: "New version ready." })).toBeVisible();
    }
    await Promise.all([
      a.waitForEvent("load"),
      a.getByRole("button", { name: "Reload" }).click(),
    ]);
    const finish = b.getByRole("status").filter({ hasText: "Reload to finish updating." });
    await expect(finish).toBeVisible();
    await expect(b.getByText("New version ready.")).toHaveCount(0);
    await Promise.all([
      b.waitForEvent("load"),
      finish.getByRole("button", { name: "Reload" }).click(),
    ]);
    await expect(b.getByRole("status")).toHaveCount(0);
  } finally {
    fs.writeFileSync(swFile, original);
  }
});

// Offline tests need the worker in charge of the page and its cache full before the network goes.
async function readyForOffline(page: Page) {
  await page.goto("/");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.waitForFunction(async () => {
    const names = await caches.keys();
    for (const n of names) {
      const cache = await caches.open(n);
      if ((await cache.keys()).length > 5) return true;
    }
    return false;
  });
}

// Wait on what's actually saved in the browser's storage rather than sleeping past the debounce.
async function savedJournals(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const req = indexedDB.open("stem-notes");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const all = req.result.transaction("journals").objectStore("journals").getAll();
          all.onsuccess = () => {
            resolve(JSON.stringify(all.result));
            req.result.close();
          };
        };
      }),
  );
}

test("opens offline and keeps writing", async ({ page, context }) => {
  await readyForOffline(page);
  await page.getByRole("button", { name: "New journal" }).click();
  await page.getByLabel("Journal name").fill("Offline journal");
  await page.getByRole("button", { name: "Create journal" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Brief" })).toBeVisible();
  await page.goto("/");
  await expect(page.locator(".journal-open").first()).toContainText("Offline journal");

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator(".journal-open").first()).toContainText("Offline journal");
  await page.locator(".journal-open").first().click();
  await page.getByLabel("The idea").fill("Written with no connection");
  await expect.poll(() => savedJournals(page)).toContain("Written with no connection");
  await context.setOffline(false);
  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(page.getByLabel("The idea")).toHaveValue("Written with no connection");
});

test("offline with a link hash and query", async ({ page, context }) => {
  await readyForOffline(page);
  await context.setOffline(true);
  await page.goto("/?x=1#nothing");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "New journal" })).toBeVisible();
});

test("api is never cached", async ({ page, context }) => {
  await readyForOffline(page);
  // A real /api/ request made while the worker is in charge of the page.
  const probe = () =>
    page.evaluate(async () => {
      try {
        const r = await fetch("/api/preview?url=https%3A%2F%2Fexample.com%2F");
        return `answered ${r.status}`;
      } catch {
        return "rejected";
      }
    });
  expect(await probe()).toMatch(/^answered/);
  const urls = await page.evaluate(async () => {
    const out: string[] = [];
    for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) out.push(r.url);
    return out;
  });
  expect(urls.length).toBeGreaterThan(0);
  expect(urls.filter((u) => new URL(u).pathname.startsWith("/api/"))).toEqual([]);
  // Offline, the same request must fail rather than return a stored body.
  await context.setOffline(true);
  expect(await probe()).toBe("rejected");
});

test("sync menu and players say so when offline", async ({ page, context }) => {
  await page.route("**/api/preview*", (route) => route.fulfill({ json: { title: "A great video", site: "YouTube" } }));
  await readyForOffline(page);
  await page.getByRole("button", { name: "New journal" }).click();
  await page.getByLabel("Journal name").fill("Offline notices");
  await page.getByRole("button", { name: "Create journal" }).click();
  const taste = page.locator("#stage-taste");
  await taste.getByLabel("Link address").fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await taste.getByRole("button", { name: "Add link" }).click();
  await expect(taste.getByRole("link", { name: "A great video" })).toBeVisible();
  await expect(taste.getByRole("button", { name: "Play A great video" })).toBeVisible();
  await expect.poll(() => savedJournals(page)).toContain("dQw4w9WgXcQ");
  await page.goto("/");
  await page.getByRole("button", { name: "Sync my journals" }).click();
  await expect(page.getByTestId("sync-status")).toContainText("Synced", { timeout: 15_000 });

  await context.setOffline(true);
  await expect(page.getByText("You're offline. Journals save on this device and send when you're back.")).toBeVisible();

  await page.locator(".journal-open").first().click();
  await expect(taste.getByText("Needs a connection to play.")).toBeVisible();
  await expect(taste.locator("iframe")).toHaveCount(0);
  await expect(taste.getByRole("button", { name: "Play A great video" })).toHaveCount(0);
  await expect(taste.getByRole("link", { name: "A great video" })).toHaveAttribute("href", /youtube\.com/);

  await context.setOffline(false);
  await expect(taste.getByRole("button", { name: "Play A great video" })).toBeVisible();
  await page.goto("/");
  page.once("dialog", (d) => void d.accept());
  await page.getByRole("button", { name: "Stop sync" }).click();
  await expect(page.getByRole("button", { name: "Sync my journals" })).toBeVisible({ timeout: 15_000 });
});

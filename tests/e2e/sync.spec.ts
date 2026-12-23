import { test, expect, type Browser, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { openSectionsByDefault, watchErrors } from "./helpers";

test.beforeEach(({ context }) => openSectionsByDefault(context));

async function newJournal(page: Page, name: string) {
  await page.getByRole("button", { name: "New journal" }).click();
  await page.getByLabel("Journal name").fill(name);
  await page.getByRole("button", { name: "Create journal" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Brief" })).toBeVisible();
}

// Turning sync on has no screen yet, so write the sync record into IndexedDB the way the app would, then reload.
async function joinSync(page: Page, key: string) {
  await page.addInitScript(() => localStorage.setItem("stemNotes.livePollMs", "500"));
  await page.route("**/api/preview*", (route) => route.fulfill({ json: { unavailable: "test" } }));
  await page.goto("/");
  // The app creates the database when it first reads it; wait for the finished upgrade, not a half-made one.
  await page.waitForFunction(async () => (await indexedDB.databases()).some((d) => d.name === "stem-notes" && (d.version ?? 0) >= 5));
  await page.evaluate(
    (k) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("stem-notes");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("syncState")) return reject(new Error("no syncState store"));
          const tx = db.transaction("syncState", "readwrite");
          tx.objectStore("syncState").put({ key: k, version: 0, base: null }, "library");
          tx.oncomplete = () => (db.close(), resolve());
          tx.onerror = () => reject(tx.error);
        };
      }),
    key,
  );
  await page.reload();
}

async function twoDevices(browser: Browser) {
  const key = randomBytes(32).toString("base64url");
  expect(key).toHaveLength(43);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  await openSectionsByDefault(ctxA);
  await openSectionsByDefault(ctxB);
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  const sent: string[] = [];
  for (const p of [a, b])
    p.on("request", (r) => {
      if (r.url().includes("/api/sync/") && r.method() === "PUT") sent.push(r.postData() ?? "");
    });
  const errors = [...[a, b].map(watchErrors)];
  await joinSync(a, key);
  await joinSync(b, key);
  return { a, b, ctxA, ctxB, sent, errors };
}

test("a journal made on one device appears on the other, and edits flow back", async ({ browser }) => {
  const { a, b, ctxA, ctxB, sent, errors } = await twoDevices(browser);

  await newJournal(a, "Night drive");
  await a.getByLabel("The idea").fill("A slow synth piece");
  // No refresh on B: sync brings it in.
  await expect(b.locator(".journal-open").first()).toContainText("Night drive", { timeout: 15_000 });
  await b.locator(".journal-open").first().click();
  await expect(b.getByLabel("The idea")).toHaveValue("A slow synth piece", { timeout: 15_000 });

  // B edits while open on both; A sees it without reloading.
  await b.getByLabel("What I want").fill("Feels like leaving a city");
  await expect(a.getByLabel("What I want")).toHaveValue("Feels like leaving a city", { timeout: 15_000 });

  // The server only ever sees ciphertext.
  expect(sent.length).toBeGreaterThan(0);
  for (const body of sent) {
    expect(body).not.toContain("Night drive");
    expect(body).not.toContain("slow synth");
    expect(body).not.toContain("leaving a city");
  }
  for (const e of errors) expect(e).toEqual([]);
  await ctxA.close();
  await ctxB.close();
});

test("both devices edit the same field offline: both versions are kept", async ({ browser }) => {
  const { a, b, ctxA, ctxB, errors } = await twoDevices(browser);

  await newJournal(a, "Clash");
  await a.getByLabel("The idea").fill("Start");
  await expect(b.locator(".journal-open").first()).toContainText("Clash", { timeout: 15_000 });
  await b.locator(".journal-open").first().click();
  await expect(b.getByLabel("The idea")).toHaveValue("Start", { timeout: 15_000 });
  await a.waitForTimeout(1500); // let both sides settle on the same saved copy

  await ctxA.setOffline(true);
  await ctxB.setOffline(true);
  await a.getByLabel("The idea").fill("Idea from A");
  await b.getByLabel("The idea").fill("Idea from B");
  await a.waitForTimeout(1000); // debounced save
  await b.waitForTimeout(1000);
  await ctxA.setOffline(false);
  await ctxB.setOffline(false);

  for (const p of [a, b]) {
    await expect(p.getByLabel("The idea")).toHaveValue(/Other version/, { timeout: 20_000 });
    // Settle, then make sure the clash was merged once, not nested.
    await p.waitForTimeout(2000);
    expect(((await p.getByLabel("The idea").inputValue()).match(/Other version/g) ?? []).length).toBe(1);
    await expect(p.getByLabel("The idea")).toHaveValue(/Idea from A/);
    await expect(p.getByLabel("The idea")).toHaveValue(/Idea from B/);
  }
  // Chrome logs fetches that fail offline, and the 409 when both devices send at once. The loop handles both, so they aren't app errors.
  const expected = (m: string) => m.includes("ERR_INTERNET_DISCONNECTED") || m.includes("409 (Conflict)");
  for (const e of errors) expect(e.filter((m) => !expected(m))).toEqual([]);
  await ctxA.close();
  await ctxB.close();
});

test("the /demo example stays on the device that opened it", async ({ browser }) => {
  const { a, b, ctxA, ctxB, sent, errors } = await twoDevices(browser);

  await a.goto("/demo");
  await expect(a.getByLabel("Journal name")).toHaveValue("jnsy.studio (example)");
  await a.getByRole("button", { name: "← Library" }).click();

  // A real journal made afterwards gets across, so a sync has run with the example present.
  await newJournal(a, "Night drive");
  await expect(b.locator(".journal-open").first()).toContainText("Night drive", { timeout: 15_000 });
  await expect(b.getByText("jnsy.studio (example)")).toHaveCount(0);

  // And an incoming change doesn't delete it from the device that has it.
  await newJournal(b, "Second thing");
  await a.getByRole("button", { name: "← Library" }).click();
  await expect(a.getByText("Second thing")).toBeVisible({ timeout: 15_000 });
  await expect(a.getByText("jnsy.studio (example)")).toBeVisible();

  for (const body of sent) expect(body).not.toContain("jnsy.studio");
  expect(errors.flat()).toEqual([]);
  await ctxA.close();
  await ctxB.close();
});

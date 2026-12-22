import { test, expect, type Browser, type Locator, type Page } from "@playwright/test";
import { openSectionsByDefault } from "./helpers";

/**
 * A second or third device, with an address of its own. The server limits requests per address, and
 * every test otherwise shares one, so two devices polling fast here would starve the tests that follow.
 */
async function device(browser: Browser, address: string) {
  const ctx = await browser.newContext({ extraHTTPHeaders: { "x-real-ip": address } });
  await openSectionsByDefault(ctx);
  return ctx;
}

/** Console and page errors, leaving out what the sync routes answer on purpose (nothing there, stopped, cut off). */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on("console", (m) => {
    const url = m.location().url;
    if (m.type() !== "error" || url.endsWith("/favicon.ico")) return;
    if (url.includes("/api/sync/") && /404|410|ERR_/.test(m.text())) return;
    errors.push(`${m.text()} ${url}`);
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

async function prep(page: Page) {
  await page.addInitScript(() => localStorage.setItem("stemNotes.livePollMs", "500"));
  await page.route("**/api/preview*", (route) => route.fulfill({ json: { unavailable: "test" } }));
}

/** A real PNG, wider than the 1600 px a synced copy is shrunk to. */
async function bigPng(page: Page, name: string, hue: number) {
  const data = await page.evaluate((h) => {
    const c = document.createElement("canvas");
    c.width = 2000;
    c.height = 1200;
    const x = c.getContext("2d")!;
    for (let i = 0; i < 10; i++) {
      x.fillStyle = `hsl(${h + i * 12} 60% ${30 + i * 4}%)`;
      x.fillRect(i * 200, 0, 200, 1200);
    }
    return c.toDataURL("image/png").split(",")[1];
  }, hue);
  return { name, mimeType: "image/png", buffer: Buffer.from(data, "base64") };
}

/** The picture is on screen and is the shrunk copy, not the original. */
async function expectSyncedCopy(img: Locator) {
  await expect(img).toBeVisible({ timeout: 30_000 });
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1600);
}

test("pictures show on a second device as smaller copies, and stay after sync stops", async ({ browser }) => {
  test.setTimeout(120_000);
  const ctxA = await device(browser, "pictures-1a");
  const ctxB = await device(browser, "pictures-1b");
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  const errors = [a, b].map(watchErrors);
  await prep(a);
  await prep(b);

  const sent: { url: string; authorization: string; body: Buffer | null }[] = [];
  a.on("request", (r) => {
    if (r.method() === "PUT" && r.url().includes("/picture/")) sent.push({ url: r.url(), authorization: r.headers()["authorization"], body: r.postDataBuffer() });
  });

  await a.goto("/");
  await a.getByRole("button", { name: "New journal" }).click();
  await a.getByLabel("Journal name").fill("Picture journal");
  // A visual project, so the draft and the final can be pictures too.
  await a.getByRole("radio", { name: /Visual/ }).check();
  await a.getByRole("button", { name: "Create journal" }).click();
  await a.locator("#stage-taste").getByTestId("taste-file-input").setInputFiles(await bigPng(a, "mood.png", 10));
  await expect(a.locator("#stage-taste .taste-card img")).toHaveCount(1);
  await a.locator("#stage-assets").getByRole("button", { name: "Add asset" }).click();
  await a.locator("#stage-assets").getByLabel("Asset name").fill("Hero photo");
  await a.locator("#stage-assets").getByTestId("asset-file-input").setInputFiles(await bigPng(a, "hero.png", 140));
  await expect(a.locator("#stage-assets").getByText("hero.png")).toBeVisible();
  await a.locator("#stage-draft").getByTestId("draft-file-input").setInputFiles(await bigPng(a, "draft.png", 220));
  await expect(a.locator("#stage-draft").getByText("draft.png")).toBeVisible();
  await a.locator("#stage-release").getByTestId("final-file-input").setInputFiles(await bigPng(a, "final.png", 300));
  await expect(a.locator("#stage-release").getByRole("img", { name: "Final: final.png" })).toBeVisible();
  await a.waitForTimeout(800); // debounced save
  await a.goto("/");

  await a.getByRole("button", { name: "Sync my journals" }).click();
  await expect(a.getByTestId("sync-status")).toContainText("Synced", { timeout: 15_000 });
  const link = await a.getByLabel("Private sync link").inputValue();
  await expect.poll(() => sent.length, { timeout: 15_000 }).toBe(4);

  await b.goto(link);
  await b.getByRole("button", { name: "Join sync" }).click();
  await b.locator(".journal-open").first().click({ timeout: 15_000 });

  const mood = b.locator("#stage-taste .taste-card img");
  const hero = b.locator("#stage-assets").getByRole("img", { name: "Hero photo" });
  await expectSyncedCopy(mood);
  await expectSyncedCopy(hero);
  await expectSyncedCopy(b.locator("#stage-draft").getByRole("img", { name: "Draft: draft.png" }));
  await expectSyncedCopy(b.locator("#stage-release").getByRole("img", { name: "Final: final.png" }));
  await expect(b.getByText("File is on your other device")).toHaveCount(0);
  await b.locator("#stage-release").getByRole("button", { name: "Draft" }).click();
  await expectSyncedCopy(b.locator("#stage-release").getByRole("img", { name: "Draft: draft.png" }));

  // A picture added while B already has the journal open turns up without a reload. B's first ask is
  // answered "not there", as it is when the words arrive before the other device has uploaded.
  let missed = 0;
  await b.route("**/picture/*", (route) => (missed++ ? route.fallback() : route.fulfill({ status: 404 })));
  await a.locator(".journal-open").first().click();
  await a.locator("#stage-taste").getByTestId("taste-file-input").setInputFiles(await bigPng(a, "later.png", 60));
  await expectSyncedCopy(b.locator("#stage-taste").getByRole("img", { name: "later" }));
  await expect(mood).toHaveCount(2);
  expect(missed).toBeGreaterThan(1);

  // Only encrypted bytes leave the device.
  expect(sent).toHaveLength(5);
  for (const { body } of sent) {
    expect(body!.length).toBeGreaterThan(40);
    expect(body!.subarray(0, 2)).not.toEqual(Buffer.from([0xff, 0xd8]));
  }

  // Stopping removes the server copies. B keeps the ones it already has.
  // B waits on the start screen: the "stopped" notice isn't saved, so a reload after B hears it would lose it.
  await b.goto("/");
  await a.goto("/");
  a.once("dialog", (d) => void d.accept());
  await a.getByRole("button", { name: "Stop sync" }).click();
  await expect(a.getByRole("button", { name: "Sync my journals" })).toBeVisible({ timeout: 15_000 });
  const gone = await a.request.get(sent[0].url, { headers: { authorization: sent[0].authorization } });
  expect(gone.status()).toBe(404);

  await expect(b.getByText(/Sync was stopped/)).toBeVisible({ timeout: 15_000 });
  await b.locator(".journal-open").first().click();
  await expect(mood).toHaveCount(2);
  await expectSyncedCopy(mood.first());
  await expectSyncedCopy(hero);

  for (const e of errors) expect(e).toEqual([]);
  await ctxA.close();
  await ctxB.close();
});

test("a final replaced on the other device shows their picture, not the old local one", async ({ browser }) => {
  const ctxA = await device(browser, "pictures-2a");
  const ctxB = await device(browser, "pictures-2b");
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  const errors = [a, b].map(watchErrors);
  await prep(a);
  await prep(b);

  await a.goto("/");
  await a.getByRole("button", { name: "New journal" }).click();
  await a.getByLabel("Journal name").fill("Replaced journal");
  await a.getByRole("radio", { name: /Visual/ }).check();
  await a.getByRole("button", { name: "Create journal" }).click();
  await a.waitForTimeout(800); // debounced save
  await a.goto("/");
  await a.getByRole("button", { name: "Sync my journals" }).click();
  await expect(a.getByTestId("sync-status")).toContainText("Synced", { timeout: 15_000 });
  const link = await a.getByLabel("Private sync link").inputValue();

  await b.goto(link);
  await b.getByRole("button", { name: "Join sync" }).click();
  await b.locator(".journal-open").first().click({ timeout: 15_000 });
  const release = b.locator("#stage-release");
  await release.getByTestId("final-file-input").setInputFiles(await bigPng(b, "mine.png", 10));
  await expect(release.getByRole("img", { name: "Final: mine.png" })).toBeVisible();

  await a.locator(".journal-open").first().click();
  await expect(a.locator("#stage-release").getByText("mine.png")).toBeVisible({ timeout: 15_000 });
  await a.locator("#stage-release").getByTestId("final-file-input").setInputFiles(await bigPng(a, "theirs.png", 200));

  // 1600 wide is the synced copy. The old file on B is 2000 wide.
  await expectSyncedCopy(release.getByRole("img", { name: "Final: theirs.png" }));

  await a.goto("/");
  a.once("dialog", (d) => void d.accept());
  await a.getByRole("button", { name: "Stop sync" }).click();
  await expect(a.getByRole("button", { name: "Sync my journals" })).toBeVisible({ timeout: 15_000 });
  for (const e of errors) expect(e).toEqual([]);
  await ctxA.close();
  await ctxB.close();
});

test("a replaced picture draft survives a reload and reaches the other device; other files say where they are", async ({ browser }) => {
  test.setTimeout(120_000);
  const ctxA = await device(browser, "pictures-3a");
  const ctxB = await device(browser, "pictures-3b");
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  const errors = [a, b].map(watchErrors);
  await prep(a);
  await prep(b);

  await a.goto("/");
  await a.getByRole("button", { name: "New journal" }).click();
  await a.getByLabel("Journal name").fill("Redraft journal");
  await a.getByRole("radio", { name: /Visual/ }).check();
  await a.getByRole("button", { name: "Create journal" }).click();
  const draft = a.locator("#stage-draft");
  await draft.getByTestId("draft-file-input").setInputFiles(await bigPng(a, "first.png", 10));
  await expect(draft.getByText("first.png")).toBeVisible();
  a.once("dialog", (d) => void d.accept());
  const chooser = a.waitForEvent("filechooser");
  await draft.getByRole("button", { name: "Replace" }).click();
  await (await chooser).setFiles(await bigPng(a, "second.png", 200));
  await expect(draft.getByText("second.png")).toBeVisible();
  await a.locator("#stage-release").getByTestId("final-file-input").setInputFiles({ name: "poster.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
  await expect(a.locator("#stage-release .file-name")).toHaveText("poster.pdf");
  await a.waitForTimeout(800); // debounced save

  await a.reload();
  await a.locator(".journal-open").first().click();
  await a.locator("#stage-release").getByRole("button", { name: "Draft" }).click();
  await expect(a.locator("#stage-release").getByRole("img", { name: "Draft: second.png" })).toBeVisible();

  await a.goto("/");
  await a.getByRole("button", { name: "Sync my journals" }).click();
  await expect(a.getByTestId("sync-status")).toContainText("Synced", { timeout: 15_000 });
  const link = await a.getByLabel("Private sync link").inputValue();

  await b.goto(link);
  await b.getByRole("button", { name: "Join sync" }).click();
  await b.locator(".journal-open").first().click({ timeout: 15_000 });
  await expectSyncedCopy(b.locator("#stage-draft").getByRole("img", { name: "Draft: second.png" }));

  const release = b.locator("#stage-release");
  // A PDF final can't be shown here.
  await expect(release.locator(".release-view")).toHaveText("File is on your other device");
  await release.getByRole("button", { name: "Draft" }).click();
  await expectSyncedCopy(release.getByRole("img", { name: "Draft: second.png" }));

  await a.goto("/");
  a.once("dialog", (d) => void d.accept());
  await a.getByRole("button", { name: "Stop sync" }).click();
  await expect(a.getByRole("button", { name: "Sync my journals" })).toBeVisible({ timeout: 15_000 });
  for (const e of errors) expect(e).toEqual([]);
  await ctxA.close();
  await ctxB.close();
});

import { test, expect, type Page } from "@playwright/test";
import { openSectionsByDefault, watchErrors } from "./helpers";

test.beforeEach(({ context }) => openSectionsByDefault(context));

async function newJournal(page: Page, name: string) {
  await page.getByRole("button", { name: "New journal" }).click();
  await page.getByLabel("Journal name").fill(name);
  await page.getByRole("radio", { name: /^Music/ }).check();
  await page.getByRole("button", { name: "Create journal" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Brief" })).toBeVisible();
}

// A phone-sized screen, as the spec asks: 375 px wide.
test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

test.beforeEach(async ({ page }) => {
  await page.route("**/api/preview*", (route) => route.fulfill({ json: { unavailable: "test" } }));
});

/** Things that stick out past the screen edge, which means sideways scrolling. */
async function overflowing(page: Page) {
  return page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const out: string[] = [];
    function* ancestors(el: Element) { for (let a = el.parentElement; a && a !== document.body; a = a.parentElement) yield a; }
    if (document.documentElement.scrollWidth > w) out.push(`page scrollWidth ${document.documentElement.scrollWidth} > ${w}`);
    for (const el of document.querySelectorAll("main *")) {
      // A strip that scrolls sideways on purpose (the stage rail) is allowed to be wider than the screen.
      if (el.parentElement?.closest("main")?.contains(el) && [...ancestors(el)].some((a) => ["auto", "scroll"].includes(getComputedStyle(a).overflowX))) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && (r.right > w + 1 || r.left < -1)) out.push(`${el.tagName.toLowerCase()}.${(el as HTMLElement).className} ${Math.round(r.left)}..${Math.round(r.right)}`);
    }
    return out.slice(0, 15);
  });
}

/** Buttons, links and fields too small to tap with a thumb (under 32 px either way). */
async function tooSmall(page: Page) {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll("main button, main a, main input:not([type=radio]):not([type=checkbox]):not([type=file]), main textarea, main select")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.height < 32 || r.width < 32) out.push(`${el.tagName.toLowerCase()} "${(el.textContent || (el as HTMLInputElement).ariaLabel || "").trim().slice(0, 20)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    return out.slice(0, 20);
  });
}

test("start screen and journal page fit a 375 px phone", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await newJournal(page, "Phone test");
  expect(await overflowing(page)).toEqual([]);

  // Writing works: the field is wide enough and typing lands.
  const idea = page.getByLabel("The idea");
  const box = (await idea.boundingBox())!;
  expect(box.width).toBeGreaterThan(250);
  await idea.fill("Typed on a phone");
  await expect(idea).toHaveValue("Typed on a phone");

  // Every section is reachable and fits.
  for (const id of ["stage-taste", "stage-assets", "stage-draft", "stage-audit", "stage-tighten", "stage-release"]) {
    const s = page.locator(`#${id}`);
    await s.scrollIntoViewIfNeeded();
    expect(await overflowing(page), id).toEqual([]);
  }
  expect(await tooSmall(page)).toEqual([]);

  // The journal's name is still visible and editable (it used to be squeezed to nothing by the buttons beside it).
  const name = page.getByLabel("Journal name");
  await page.evaluate(() => window.scrollTo(0, 0));
  expect((await name.boundingBox())!.width).toBeGreaterThan(200);

  // Back to the start screen.
  await page.goto("/");
  await expect(page.getByRole("button", { name: "New journal" })).toBeVisible();
  expect(await overflowing(page)).toEqual([]);
  expect(await tooSmall(page)).toEqual([]);
  expect(errors).toEqual([]);
});

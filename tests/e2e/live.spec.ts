import { test, expect, type Page } from "@playwright/test";
import { dropFiles, openSectionsByDefault, SONG, watchErrors } from "./helpers";

test.beforeEach(({ context }) => openSectionsByDefault(context));

// Poll every half second so changes show up quickly.
const fast = (page: Page) => page.addInitScript(() => localStorage.setItem("stemNotes.livePollMs", "500"));

const noteBoxes = (page: Page) => page.getByLabel("Note", { exact: true });

async function openShare(page: Page) {
  const panel = page.getByRole("dialog", { name: "Share and export notes" });
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "Share & export" }).click();
  return panel;
}

test("live link: two people stay in step, and the server only sees ciphertext", async ({ page, browser }) => {
  const errors = watchErrors(page);
  await fast(page);
  const sent: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/api/live/") && r.method() === "PUT") sent.push(r.postData() ?? "");
  });

  // A imports a file, leaves a note, and starts a live link.
  await page.goto("/");
  await dropFiles(page, [SONG]);
  await expect(page.locator('.wave-area[data-lane="mix"]')).toBeVisible({ timeout: 30_000 });
  await page.locator('.wave-area[data-lane="mix"]').click();
  await page.keyboard.press("c");
  await noteBoxes(page).first().fill("hats too bright here");
  await page.keyboard.press("Escape");
  const share = await openShare(page);
  await share.getByRole("button", { name: "Start live link" }).click();
  const link = await share.getByLabel("Live link").inputValue();
  expect(link).toMatch(/#live=[\w-]{43}$/);
  await expect(page.getByTestId("live-status")).toHaveText("Live · synced");
  await page.keyboard.press("Escape");

  // B opens the link in a fresh browser and drops the same file.
  const other = await browser.newContext();
  const pageB = await other.newPage();
  const errorsB = watchErrors(pageB);
  await fast(pageB);
  await pageB.goto(link);
  await expect(pageB.getByRole("region", { name: "Notes waiting for audio" })).toContainText("1 note for Song");
  await dropFiles(pageB, [SONG]);
  await expect(pageB.locator('.wave-area[data-lane="mix"]')).toBeVisible({ timeout: 30_000 });
  await expect(pageB.locator(".warning")).toContainText("Joined the live link (1 note)");
  await expect(noteBoxes(pageB)).toHaveCount(1);
  await expect(noteBoxes(pageB).first()).toHaveValue("hats too bright here");
  await expect(pageB.getByTestId("live-status")).toHaveText("Live · synced");
  expect(new URL(pageB.url()).hash).toBe("");

  // B ticks it off and adds a note on the bass: A sees both.
  await pageB.getByRole("checkbox", { name: "Done", exact: true }).first().check();
  // Click late in the track so B's note sorts after A's, which sits in the middle.
  const lane = (await pageB.locator('.wave-area[data-lane="mix"]').boundingBox())!;
  await pageB.mouse.click(lane.x + lane.width * 0.9, lane.y + lane.height / 2);
  await pageB.keyboard.press("c");
  await noteBoxes(pageB).nth(1).fill("bass fixed?");
  await pageB.keyboard.press("Escape");
  await expect(noteBoxes(page)).toHaveCount(2, { timeout: 10_000 });
  await expect(page.getByRole("checkbox", { name: "Done", exact: true }).first()).toBeChecked();
  await expect(noteBoxes(page).nth(1)).toHaveValue("bass fixed?");

  // A edits B's note and deletes the first one: B sees that.
  await noteBoxes(page).nth(1).fill("bass fixed, thanks");
  await page.getByRole("button", { name: "Delete note 1" }).click();
  await expect(noteBoxes(pageB)).toHaveCount(1, { timeout: 10_000 });
  await expect(noteBoxes(pageB).first()).toHaveValue("bass fixed, thanks");

  // Both reload: the sessions remember the link and stay in step.
  await pageB.reload();
  await pageB.getByRole("button", { name: /song/i }).first().click();
  await expect(pageB.getByTestId("live-status")).toHaveText("Live · synced", { timeout: 30_000 });
  await noteBoxes(pageB).first().fill("bass sorted");
  await expect(noteBoxes(page).first()).toHaveValue("bass sorted", { timeout: 10_000 });

  // Nothing readable ever went to the server.
  expect(sent.length).toBeGreaterThan(0);
  for (const body of sent) {
    expect(body).not.toContain("bass");
    expect(body).not.toContain("hats");
  }

  // A stops sharing: B is told, and keeps the notes.
  page.once("dialog", (d) => void d.accept());
  await (await openShare(page)).getByRole("button", { name: "Stop sharing" }).click();
  await expect(page.getByTestId("live-status")).toHaveCount(0);
  await expect(pageB.locator(".warning")).toContainText("This live link has ended", { timeout: 10_000 });
  await expect(pageB.getByTestId("live-status")).toHaveCount(0);
  await expect(noteBoxes(pageB)).toHaveCount(1);

  expect(errors).toEqual([]);
  expect(errorsB).toEqual([]);
  await other.close();
});

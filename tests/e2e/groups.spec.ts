import { test, expect, type Page } from "@playwright/test";
import { watchErrors } from "./helpers";

// Tall enough that nothing being dragged starts near the bottom edge. There the page auto-scrolls mid-drag,
// and the drop lands somewhere other than where it was aimed.
test.use({ viewport: { width: 1280, height: 1100 } });

async function makeJournal(page: Page, name: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "New journal" }).click();
  await page.getByLabel("Journal name").fill(name);
  await page.getByRole("button", { name: "Create journal" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Brief" })).toBeVisible();
  await page.goto("/");
}

async function makeGroup(page: Page, name: string, description = "") {
  await page.getByRole("button", { name: "New group" }).click();
  await page.getByLabel("Group name").fill(name);
  if (description) await page.getByLabel("Description").fill(description);
  await page.getByRole("button", { name: "Create group" }).click();
  await expect(page.getByRole("heading", { level: 3, name })).toBeVisible();
}

/** Drag with the mouse from one element's centre to another's. */
async function drag(page: Page, from: ReturnType<Page["locator"]>, to: ReturnType<Page["locator"]>, toY = 0.5) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 6, a.y + a.height / 2 + 6, { steps: 3 });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height * toY, { steps: 12 });
  await page.mouse.up();
}

/** Keyboard dragging needs a beat between presses for the page to catch up. */
async function press(page: Page, ...keys: string[]) {
  for (const k of keys) {
    await page.keyboard.press(k);
    await page.waitForTimeout(250);
  }
}

// A drop is saved a moment after it shows; reloading in that gap would lose it.
const saved = (page: Page) => page.waitForTimeout(400);

const names = (page: Page, zone: string) => page.locator(`[data-testid="${zone}"] .recent-name`);
const groupNames = (page: Page) => page.locator("section.group:not(.ungrouped) h3");

test.beforeEach(async ({ page }) => {
  await page.route("**/api/preview*", (route) => route.fulfill({ json: { unavailable: "test" } }));
});

test("with no groups the list looks as it did, and new journals go on top", async ({ page }) => {
  await makeJournal(page, "first");
  await makeJournal(page, "second");
  await expect(page.getByRole("heading", { level: 3 })).toHaveCount(0);
  await expect(page.locator(".recent-name")).toHaveText(["second", "first"]);
  await expect(page.getByLabel(/^Group for/)).toHaveCount(0);
});

test("make a group, drag a journal in and back out, and it survives a reload", async ({ page }) => {
  const errors = watchErrors(page);
  await makeJournal(page, "alpha");
  await makeJournal(page, "beta");
  await makeGroup(page, "Stillness", "The audio piece");
  await expect(page.getByText("The audio piece")).toBeVisible();
  await expect(page.getByText("Drag a journal here")).toBeVisible(); // the empty group
  await expect(page.getByRole("heading", { level: 3, name: "Ungrouped" })).toBeVisible();

  await drag(page, page.getByRole("button", { name: "Move alpha" }), page.getByText("Drag a journal here"));
  await expect(names(page, "zone-group")).toHaveText(["alpha"]);
  await expect(names(page, "zone-ungrouped")).toHaveText(["beta"]);
  await saved(page);

  await page.reload();
  await expect(names(page, "zone-group")).toHaveText(["alpha"]);
  await expect(names(page, "zone-ungrouped")).toHaveText(["beta"]);

  // Back out: drop it onto the Ungrouped list, above beta.
  await drag(page, page.getByRole("button", { name: "Move alpha" }), page.getByRole("button", { name: "Move beta" }), 0.2);
  await expect(names(page, "zone-ungrouped")).toHaveText(["alpha", "beta"]);
  await expect(page.getByText("Drag a journal here")).toBeVisible();
  expect(errors).toEqual([]);
});

test("reorder groups and journals by dragging", async ({ page }) => {
  await makeJournal(page, "one");
  await makeJournal(page, "two");
  await makeGroup(page, "First made");
  await makeGroup(page, "Second made");
  await expect(groupNames(page)).toHaveText(["Second made", "First made"]); // new on top

  await drag(page, page.getByRole("button", { name: "Move the group Second made" }), page.getByRole("button", { name: "Move the group First made" }), 0.8);
  await expect(groupNames(page)).toHaveText(["First made", "Second made"]);
  await saved(page);

  await drag(page, page.getByRole("button", { name: "Move two" }), page.getByRole("button", { name: "Move one" }), 0.8);
  await expect(names(page, "zone-ungrouped")).toHaveText(["one", "two"]);
  await saved(page);

  await page.reload();
  await expect(groupNames(page)).toHaveText(["First made", "Second made"]);
  await expect(names(page, "zone-ungrouped")).toHaveText(["one", "two"]);
});

test("the Group dropdown moves a journal, and deleting a group keeps its journals", async ({ page }) => {
  await makeJournal(page, "solo");
  await makeGroup(page, "Project");
  await page.getByLabel("Group for solo").selectOption({ label: "Project" });
  await expect(names(page, "zone-group")).toHaveText(["solo"]);
  await page.getByLabel("Group for solo").selectOption({ label: "No group" });
  await expect(names(page, "zone-ungrouped")).toHaveText(["solo"]);
  await page.getByLabel("Group for solo").selectOption({ label: "Project" });

  // Cancel throws the typing away: the next Edit starts from what is saved.
  await page.getByRole("button", { name: "Edit the group Project" }).click();
  await page.getByLabel("Group name").fill("Never saved");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Edit the group Project" }).click();
  await expect(page.getByLabel("Group name")).toHaveValue("Project");
  await page.getByLabel("Group name").fill("Renamed");
  await page.getByLabel("Description").fill("Now described");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("heading", { level: 3, name: "Renamed" })).toBeVisible();
  await expect(page.getByText("Now described")).toBeVisible();

  let message = "";
  page.once("dialog", (d) => {
    message = d.message();
    void d.accept();
  });
  await page.getByRole("button", { name: "Delete the group Renamed" }).click();
  await expect.poll(() => message).toBe("Delete the group “Renamed”? Its journals will move to Ungrouped.");
  await expect(page.getByRole("heading", { level: 3 })).toHaveCount(0);
  await expect(page.locator(".recent-name")).toHaveText(["solo"]);
});

test("the keyboard can drag a journal between lists and reorder groups", async ({ page }) => {
  await makeJournal(page, "kb");
  await makeGroup(page, "Target");
  await makeGroup(page, "Other");

  const handle = page.getByRole("button", { name: "Move kb" });
  await handle.focus();
  await press(page, "Space", "ArrowUp", "Space"); // one step up lands in the nearest group, "Target"
  await expect(page.locator("section.group:not(.ungrouped) .recent-name")).toHaveText(["kb"]);
  await saved(page);

  await page.reload();
  await expect(page.locator("section.group:not(.ungrouped) .recent-name")).toHaveText(["kb"]);

  const groupHandle = page.getByRole("button", { name: "Move the group Other" });
  await expect(groupNames(page)).toHaveText(["Other", "Target"]);
  await groupHandle.focus();
  await press(page, "Space", "ArrowDown", "Space");
  await expect(groupNames(page)).toHaveText(["Target", "Other"]);
  await saved(page);
  await page.reload();
  await expect(groupNames(page)).toHaveText(["Target", "Other"]);
});

test("letting go over nothing puts a journal back where it was", async ({ page }) => {
  await makeJournal(page, "stay");
  await makeGroup(page, "Elsewhere");
  const handle = page.getByRole("button", { name: "Move stay" });
  const a = (await handle.boundingBox())!;
  const target = (await page.getByText("Drag a journal here").boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + 20, target.y + 10, { steps: 10 });
  await expect(names(page, "zone-group")).toHaveText(["stay"]); // slid into the group while dragging
  await page.keyboard.press("Escape"); // cancel
  await page.mouse.up();
  await expect(names(page, "zone-ungrouped")).toHaveText(["stay"]);
  await saved(page);
  await page.reload();
  await expect(names(page, "zone-ungrouped")).toHaveText(["stay"]);
});

test("the + on a group makes a new journal straight into it", async ({ page }) => {
  await makeJournal(page, "already here");
  await makeGroup(page, "Album");
  await page.getByRole("button", { name: "New journal in Album" }).click();
  await expect(page.getByText("It will go in the group “Album”.")).toBeVisible();
  await page.getByLabel("Journal name").fill("track one");
  await page.getByRole("button", { name: "Create journal" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Brief" })).toBeVisible();
  await page.goto("/");
  await expect(names(page, "zone-group")).toHaveText(["track one"]);
  await expect(names(page, "zone-ungrouped")).toHaveText(["already here"]);

  // The plain New journal button still goes to Ungrouped, and comes first in the row.
  await expect(page.locator(".journals-head .row button")).toHaveText(["Import", "New journal", "New group"]);
});

import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { dropFiles, STEMS, watchErrors } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("stemNotesDebug", "1"));
});

const noteBoxes = (page: Page) => page.getByLabel("Note", { exact: true });

async function openShare(page: Page) {
  const panel = page.getByRole("dialog", { name: "Share and export notes" });
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "Share & export" }).click();
  return panel;
}

test("send notes by link, reply with a file, export markers", async ({ page, browser }) => {
  const errors = watchErrors(page);

  // Person A: import stems and leave two notes, one on hats and one on the mix.
  await page.goto("/");
  await dropFiles(page, STEMS);
  await expect(page.locator(".tl-stem")).toHaveCount(4, { timeout: 30_000 });
  const hats = (await page.locator('.tl-stem[data-stem="hats"] .wave-area').boundingBox())!;
  await page.mouse.move(hats.x + hats.width * 0.2, hats.y + hats.height / 2);
  await page.mouse.down();
  await page.mouse.move(hats.x + hats.width * 0.4, hats.y + hats.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.press("c");
  await noteBoxes(page).first().fill("hats too bright here");
  await page.keyboard.press("Escape");
  // Typing in a note can scroll the page, so bring the mix lane back into view first.
  await page.locator('.wave-area[data-lane="mix"]').scrollIntoViewIfNeeded();
  const mix = (await page.locator('.wave-area[data-lane="mix"]').boundingBox())!;
  await page.mouse.click(mix.x + mix.width * 0.8, mix.y + mix.height / 2);
  await page.keyboard.press("c");
  await noteBoxes(page).nth(1).fill("ending's a bit abrupt");
  await page.keyboard.press("Escape");

  // Typing a tempo mustn't trigger shortcuts ("0" would unmute and unsolo everything).
  await page.getByRole("button", { name: "Solo bass" }).click();
  const share = await openShare(page);
  await share.getByLabel("Project tempo in BPM").fill("100");
  await expect(page.getByRole("button", { name: "Solo bass" })).toHaveAttribute("aria-pressed", "true");

  // Markers: a real MIDI file.
  const [mid] = await Promise.all([page.waitForEvent("download"), share.getByRole("button", { name: "Download markers .mid" }).click()]);
  expect(mid.suggestedFilename()).toBe("new session markers.mid");
  const midBytes = await readFile((await mid.path())!);
  expect(midBytes.subarray(0, 4).toString()).toBe("MThd");
  expect(midBytes.includes(Buffer.from("1 hats: hats too bright here"))).toBe(true);

  // The share link.
  await share.getByRole("button", { name: "Copy link" }).click();
  const link = await share.getByLabel("Share link").inputValue();
  expect(link).toMatch(/#notes=[\w-]+$/);

  // Person B, in a fresh browser with nothing saved, opens the link and drops the same stems.
  const other = await browser.newContext();
  const pageB = await other.newPage();
  const errorsB = watchErrors(pageB);
  await pageB.goto(link);
  await expect(pageB.getByRole("region", { name: "Notes waiting for audio" })).toContainText("2 notes for new session");
  await dropFiles(pageB, STEMS);
  await expect(pageB.locator(".tl-stem")).toHaveCount(4, { timeout: 30_000 });
  await expect(pageB.getByRole("status").first()).toContainText("Added 2 notes from the link.");
  await expect(noteBoxes(pageB)).toHaveCount(2);
  await expect(noteBoxes(pageB).first()).toHaveValue("hats too bright here");
  await expect(pageB.locator(".note-stem option:checked")).toHaveText(["hats", "mix"]);
  expect(new URL(pageB.url()).hash).toBe("");

  // B ticks the hats note off and sends back a .stemnotes file.
  await pageB.getByRole("checkbox", { name: "Done", exact: true }).first().check();
  const shareB = await openShare(pageB);
  const [reply] = await Promise.all([pageB.waitForEvent("download"), shareB.getByRole("button", { name: "Download .stemnotes" }).click()]);
  expect(reply.suggestedFilename()).toBe("new session.stemnotes");
  // Read it now: downloads are deleted when their browser closes.
  const replyBytes = await readFile((await reply.path())!);
  expect(errorsB).toEqual([]);
  await other.close();

  // A opens the reply: the note is ticked, nothing duplicated. Opening it again changes nothing.
  const shareA = await openShare(page);
  await page.getByTestId("notes-file-input").setInputFiles({ name: "reply.stemnotes", mimeType: "application/json", buffer: replyBytes });
  await expect(shareA.getByRole("status")).toHaveText("Updated 1 from reply.stemnotes.");
  await expect(page.getByRole("checkbox", { name: "Done", exact: true }).first()).toBeChecked();
  await expect(noteBoxes(page)).toHaveCount(2);
  await page.getByTestId("notes-file-input").setInputFiles({ name: "reply.stemnotes", mimeType: "application/json", buffer: replyBytes });
  await expect(shareA.getByRole("status")).toHaveText("Nothing new from reply.stemnotes: every note was already here.");

  // A bad file is refused with a plain message.
  await page.getByTestId("notes-file-input").setInputFiles({ name: "bad.stemnotes", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(shareA.getByRole("status")).toHaveText("That isn't a Stem Notes file.");

  expect(errors).toEqual([]);
});

test("a notes file on the start screen offers the matching saved session", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await dropFiles(page, STEMS);
  await expect(page.locator(".tl-stem")).toHaveCount(4, { timeout: 30_000 });
  await page.keyboard.press("c");
  await noteBoxes(page).first().fill("from me");
  await page.keyboard.press("Escape");
  const share = await openShare(page);
  const [dl] = await Promise.all([page.waitForEvent("download"), share.getByRole("button", { name: "Download .stemnotes" }).click()]);
  const file = JSON.parse(await readFile((await dl.path())!, "utf8"));

  // Someone else's notes on the same session, as a file with a new note in it.
  file.notes.push({ id: "theirs", start: 1, end: null, text: "from them", resolved: false, createdAt: 1, stemId: file.session.stems[0].id });
  await page.waitForTimeout(800); // debounced save
  await page.getByRole("button", { name: "← Library" }).click();
  await page.getByTestId("start-notes-input").setInputFiles({ name: "theirs.stemnotes", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)) });
  const pending = page.getByRole("region", { name: "Notes waiting for audio" });
  await expect(pending).toContainText("2 notes for new session");
  await pending.getByRole("button", { name: "Open in “new session”" }).click();
  await expect(page.locator(".tl-stem")).toHaveCount(4, { timeout: 30_000 });
  await expect(page.getByRole("status").first()).toContainText("Added 1 note from theirs.stemnotes.");
  await expect(noteBoxes(page)).toHaveCount(2);
  expect(errors).toEqual([]);
});

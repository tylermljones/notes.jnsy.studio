import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { newJournal as newJournalFor } from "../../src/lib/journal";
import { packJournal } from "../../src/lib/journalFile";
import { openSectionsByDefault, SONG, watchErrors, wav, sin } from "./helpers";

test.beforeEach(({ context }) => openSectionsByDefault(context));

export async function newJournal(page: Page, name: string, type: "Music" | "Software" | "Visual" | "Something else" = "Music") {
  await page.getByRole("button", { name: "New journal" }).click();
  await page.getByLabel("Journal name").fill(name);
  await page.getByRole("radio", { name: new RegExp(`^${type}`) }).check();
  await page.getByRole("button", { name: "Create journal" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Brief" })).toBeVisible();
}

// Link previews would reach out to real sites. Every test gets "no preview" unless it sets its own answer.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/preview*", (route) => route.fulfill({ json: { unavailable: "test" } }));
});

const HEADINGS = ["1 Moodboard", "2 Asset creation", "Brief", "3 Assemble draft", "4 Critical audit", "5 Tighten up", "6 Release and reflect"];

test("make a journal, fill the brief, and it survives a reload", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await newJournal(page, "Night drive");

  // One page: every section is here together, in order.
  await expect(page.locator("main.journal h2.stage-title")).toHaveText(HEADINGS);
  await expect(page.getByRole("navigation", { name: "Stages" }).getByRole("link")).toHaveText(HEADINGS);

  await page.getByLabel("Inspiration").fill("Empty motorway at 2am");
  await page.getByLabel("The idea").fill("A slow synth piece");
  await page.getByLabel("What I want").fill("Feels like leaving a city");
  // Tighten up is on the same page: no navigation needed.
  await page.getByLabel("Mixdown notes and changes").fill("Less low end in the intro");

  // The rail jumps to a section.
  await page.getByRole("navigation", { name: "Stages" }).getByRole("link", { name: "5 Tighten up" }).click();
  await expect(page.locator("#stage-tighten")).toBeInViewport();

  await page.waitForTimeout(800); // debounced save
  await page.reload();
  await expect(page.locator(".journal-open").first()).toContainText("Night drive");
  await page.locator(".journal-open").first().click();
  await expect(page.getByLabel("Inspiration")).toHaveValue("Empty motorway at 2am");
  await expect(page.getByLabel("The idea")).toHaveValue("A slow synth piece");
  await expect(page.getByLabel("What I want")).toHaveValue("Feels like leaving a city");
  await expect(page.getByLabel("Mixdown notes and changes")).toHaveValue("Less low end in the intro");
  expect(errors).toEqual([]);
});

test("changing type keeps the brief", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "App idea");
  await page.getByLabel("The idea").fill("A habit tracker");
  await page.getByRole("radio", { name: /^Software/ }).check();
  await expect(page.getByLabel("The idea")).toHaveValue("A habit tracker");
  await page.waitForTimeout(800);
  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(page.getByRole("radio", { name: /^Software/ })).toBeChecked();
  await expect(page.getByLabel("The idea")).toHaveValue("A habit tracker");
});

// A 1x1 PNG.
export const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==", "base64");

test("mood board takes a link and an image", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await newJournal(page, "Mood");
  const taste = page.locator("#stage-taste");

  await taste.getByLabel("Link address").fill("example.com/ref");
  await taste.getByLabel("Link title").fill("Reference site");
  await taste.getByRole("button", { name: "Add link" }).click();
  const link = taste.getByRole("link", { name: "Reference site" });
  await expect(link).toHaveAttribute("href", "https://example.com/ref");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", "noopener noreferrer");

  await taste.getByTestId("taste-file-input").setInputFiles({ name: "sunset.png", mimeType: "image/png", buffer: PNG });
  await expect(taste.getByRole("img", { name: "sunset" })).toBeVisible();

  await page.waitForTimeout(800);
  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(page.locator("#stage-taste").getByRole("link", { name: "Reference site" })).toBeVisible();
  await expect(page.locator("#stage-taste").getByRole("img", { name: "sunset" })).toBeVisible();

  await page.locator("#stage-taste").getByRole("button", { name: "Delete Reference site" }).click();
  await expect(page.locator("#stage-taste").getByRole("link", { name: "Reference site" })).toHaveCount(0);
  expect(errors).toEqual([]);
});

/** Drops what a browser hands over when something is dragged in: some text flavours and maybe a picture. */
async function dropOnBoard(page: Page, data: Record<string, string>, picture?: string) {
  await page.evaluate(
    ({ data, picture, png }) => {
      const dt = new DataTransfer();
      for (const [type, value] of Object.entries(data)) dt.setData(type, value);
      if (picture) dt.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], picture, { type: "image/png" }));
      document.querySelector("#stage-taste .media-board")!.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    },
    { data, picture, png: PNG.toString("base64") },
  );
}

test("something dragged in from a web page is added as a link", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "Mood");
  const taste = page.locator("#stage-taste");

  // A dragged web picture brings its address and a copy of itself. The address wins.
  await dropOnBoard(page, { "text/uri-list": "https://nz.pinterest.com/pin/123/" }, "pin.png");
  await expect(taste.getByRole("link", { name: "nz.pinterest.com" })).toHaveAttribute("href", "https://nz.pinterest.com/pin/123/");
  await expect(taste.locator(".taste-card")).toHaveCount(1);

  // A picture with no address is still saved as a picture.
  await dropOnBoard(page, {}, "sunset.png");
  await expect(taste.getByRole("img", { name: "sunset" })).toBeVisible();
  await expect(taste.locator(".taste-card")).toHaveCount(2);

  // Dragging a card's own link around the page must not copy it.
  await page.evaluate(() => {
    const link = document.querySelector("#stage-taste .taste-card a")!;
    const dt = new DataTransfer();
    dt.setData("text/uri-list", (link as HTMLAnchorElement).href);
    link.dispatchEvent(new DragEvent("dragstart", { dataTransfer: dt, bubbles: true }));
    document.querySelector("#stage-taste .media-board")!.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    link.dispatchEvent(new DragEvent("dragend", { bubbles: true }));
  });
  await expect(taste.locator(".taste-card")).toHaveCount(2);
});

test("mood board refuses unsafe links and non-images", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "Mood");
  const taste = page.locator("#stage-taste");
  await taste.getByLabel("Link address").fill("javascript:alert(1)");
  await taste.getByRole("button", { name: "Add link" }).click();
  await expect(taste.getByRole("alert")).toContainText("web address");
  await expect(taste.locator(".taste-card")).toHaveCount(0);

  await taste.getByTestId("taste-file-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
  await expect(taste.getByRole("alert")).toContainText("Only images, audio, PDFs and links");
  await expect(taste.locator(".taste-card")).toHaveCount(0);
});

test("a YouTube link gets a thumbnail and plays inside the journal only when asked", async ({ page }) => {
  const errors = watchErrors(page);
  await page.route("**/api/preview*", (route) =>
    route.fulfill({ json: { title: "A great video", site: "YouTube", image: { type: "image/png", data: PNG.toString("base64") } } }),
  );
  // Stand in for YouTube so the test needs no internet. The page's security policy still decides whether the frame may load.
  await page.route("https://www.youtube-nocookie.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<p>player</p>" }));
  await page.goto("/");
  await newJournal(page, "Mood");
  const taste = page.locator("#stage-taste");
  await taste.getByLabel("Link address").fill("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await taste.getByRole("button", { name: "Add link" }).click();

  // The title from the page replaces the plain host name, and the picture is stored and shown.
  await expect(taste.getByRole("link", { name: "A great video" })).toBeVisible();
  await expect(taste.locator(".embed-poster img")).toBeVisible();
  await expect(taste.locator("iframe")).toHaveCount(0);

  await taste.getByRole("button", { name: "Play A great video" }).click();
  const frame = taste.locator("iframe.taste-embed");
  await expect(frame).toHaveAttribute("src", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
  await expect(frame).toHaveAttribute("referrerpolicy", "strict-origin-when-cross-origin");
  await expect(page.frameLocator("iframe.taste-embed").getByText("player")).toBeVisible();

  // The preview picture comes back after a reload, from the browser's own storage.
  await page.waitForTimeout(800);
  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(page.locator("#stage-taste .embed-poster img")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a Pinterest board link becomes a collage card with its pin count", async ({ page }) => {
  const errors = watchErrors(page);
  const pic = { type: "image/png", data: PNG.toString("base64") };
  await page.route("**/api/preview*", (route) =>
    route.fulfill({ json: { title: "taste-brain", site: "Pinterest", pins: 62, images: [pic, pic, pic, pic] } }),
  );
  await page.goto("/");
  await newJournal(page, "Mood");
  const taste = page.locator("#stage-taste");
  await taste.getByLabel("Link address").fill("https://nz.pinterest.com/someone/taste-brain/");
  await taste.getByRole("button", { name: "Add link" }).click();
  await expect(taste.getByRole("link", { name: "taste-brain", exact: true })).toBeVisible();
  await expect(taste.locator(".taste-host")).toContainText("Pinterest · 62 pins · nz.pinterest.com");
  // The pictures are joined into one JPEG and stored like any other preview picture.
  const thumb = taste.locator("a.taste-thumb img");
  await expect(thumb).toBeVisible();
  const size = await thumb.evaluate((el: HTMLImageElement) => [el.naturalWidth, el.naturalHeight]);
  expect(size).toEqual([640, 480]);
  await page.waitForTimeout(800);
  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(page.locator("#stage-taste a.taste-thumb img")).toBeVisible();
  expect(errors).toEqual([]);
});

test("a link still works when no preview can be fetched", async ({ page }) => {
  await page.route("**/api/preview*", (route) => route.fulfill({ json: { unavailable: "The site said 403." } }));
  await page.goto("/");
  await newJournal(page, "Mood");
  const taste = page.locator("#stage-taste");
  await taste.getByLabel("Link address").fill("example.com/poster");
  await taste.getByRole("button", { name: "Add link" }).click();
  await expect(taste.getByRole("link", { name: "example.com" })).toHaveAttribute("href", "https://example.com/poster");
  await expect(taste.locator(".taste-host")).not.toContainText("getting preview");
  await expect(taste.locator("img, iframe")).toHaveCount(0);
});

test("a link deleted before its preview arrives leaves no picture behind", async ({ page }) => {
  await page.route("**/api/preview*", async (route) => {
    await new Promise((r) => setTimeout(r, 700));
    await route.fulfill({ json: { title: "Late", image: { type: "image/png", data: PNG.toString("base64") } } }).catch(() => {});
  });
  await page.goto("/");
  await newJournal(page, "Mood");
  const taste = page.locator("#stage-taste");
  await taste.getByLabel("Link address").fill("example.com/late");
  await taste.getByRole("button", { name: "Add link" }).click();
  await taste.getByRole("button", { name: "Delete example.com" }).click();
  await page.waitForTimeout(1500);
  await expect(taste.locator(".taste-card")).toHaveCount(0);
  const stored = await page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.databases().then((dbs) => dbs.map((d) => d.name!));
        open.then((names) => {
          let total = 0;
          let left = names.length;
          for (const name of names) {
            const req = indexedDB.open(name);
            req.onerror = () => reject(req.error);
            req.onsuccess = () => {
              const db = req.result;
              if (db.objectStoreNames.contains("files")) {
                const c = db.transaction("files").objectStore("files").count();
                c.onsuccess = () => {
                  total += c.result;
                  db.close();
                  if (--left === 0) resolve(total);
                };
              } else {
                db.close();
                if (--left === 0) resolve(total);
              }
            };
          }
          if (!names.length) resolve(0);
        });
      }),
  );
  expect(stored).toBe(0);
});

test("audio files and PDFs can be dropped onto the mood board and are shown in place", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await newJournal(page, "Mood");
  const taste = page.locator("#stage-taste");
  await taste.getByTestId("taste-file-input").setInputFiles([
    { name: "sketch.wav", mimeType: "audio/wav", buffer: Buffer.from(wav(0.3, [sin(220, 0.2)])) },
    { name: "brief.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF") },
  ]);
  await expect(taste.locator("audio[aria-label='sketch']")).toBeVisible();
  await expect(taste.locator("iframe[title='brief']")).toBeVisible();
  await expect(taste.getByRole("link", { name: /Open brief\.pdf/ })).toHaveAttribute("href", /^blob:/);

  await page.waitForTimeout(800);
  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(page.locator("#stage-taste audio[aria-label='sketch']")).toBeVisible();
  await expect(page.locator("#stage-taste iframe[title='brief']")).toBeVisible();
  expect(errors).toEqual([]);
});

test("assets list keeps the reason for each item", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await newJournal(page, "Assets", "Visual");
  const assets = page.locator("#stage-assets");

  await assets.getByRole("button", { name: "Add asset" }).click();
  await assets.getByLabel("Asset name").first().fill("Hero photo");
  await assets.getByLabel("Why it's here").first().fill("Sets the mood on the first screen");
  await assets.getByRole("button", { name: "Add asset" }).click();
  await assets.getByLabel("Asset name").nth(1).fill("Logo");
  // No reason yet: a gentle hint, not an error.
  await expect(assets.getByText("Say why this earns its place")).toHaveCount(1);

  await assets.getByTestId("asset-file-input").first().setInputFiles({ name: "hero.png", mimeType: "image/png", buffer: PNG });
  await expect(assets.getByText("hero.png")).toBeVisible();

  await page.waitForTimeout(800);
  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(page.locator("#stage-assets").getByLabel("Asset name").first()).toHaveValue("Hero photo");
  await expect(page.locator("#stage-assets").getByLabel("Why it's here").first()).toHaveValue("Sets the mood on the first screen");
  await expect(page.locator("#stage-assets").getByText("hero.png")).toBeVisible();

  const filesCount = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const req = indexedDB.open("stem-notes");
          req.onsuccess = () => {
            const c = req.result.transaction("files").objectStore("files").count();
            c.onsuccess = () => {
              resolve(c.result);
              req.result.close();
            };
          };
        }),
    );
  expect(await filesCount()).toBe(1);
  await page.locator("#stage-assets").getByRole("button", { name: "Delete Hero photo" }).click();
  await expect(page.locator("#stage-assets").getByLabel("Asset name")).toHaveCount(1);
  expect(await filesCount()).toBe(0);
  expect(errors).toEqual([]);
});

const SECOND_SONG = { name: "Take two.wav", data: wav(2, [sin(440, 0.3), sin(440, 0.3)]) };

test("music draft takes one audio file and refuses other files", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await newJournal(page, "Song", "Music");
  const draft = page.locator("#stage-draft");

  await draft.getByTestId("draft-file-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
  await expect(draft.getByRole("alert")).toContainText("audio");
  await expect(draft.getByText("Song.wav")).toHaveCount(0);

  await draft.getByTestId("draft-file-input").setInputFiles({ name: SONG.name, mimeType: "audio/wav", buffer: SONG.data });
  await expect(draft.getByText("Song.wav")).toBeVisible({ timeout: 30_000 });

  await page.waitForTimeout(800);
  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(page.locator("#stage-draft").getByText("Song.wav")).toBeVisible();

  // Replace: say no and nothing changes, say yes and the new file shows.
  page.once("dialog", (d) => void d.dismiss());
  await page.locator("#stage-draft").getByRole("button", { name: "Replace" }).click();
  await expect(page.locator("#stage-draft").getByText("Song.wav")).toBeVisible();
  page.once("dialog", (d) => void d.accept());
  await page.locator("#stage-draft").getByRole("button", { name: "Replace" }).click();
  await page.locator("#stage-draft").getByTestId("draft-file-input").setInputFiles({ name: SECOND_SONG.name, mimeType: "audio/wav", buffer: SECOND_SONG.data });
  await expect(page.locator("#stage-draft").getByText("Take two.wav")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#stage-draft").getByText("Song.wav")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a software draft takes any file", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "App", "Software");
  const draft = page.locator("#stage-draft");
  await draft.getByTestId("draft-file-input").setInputFiles({ name: "build.zip", mimeType: "application/zip", buffer: Buffer.from("zip") });
  await expect(draft.getByText("build.zip")).toBeVisible();
  page.once("dialog", (d) => void d.accept());
  await draft.getByRole("button", { name: "Remove" }).click();
  await expect(draft.getByText("build.zip")).toHaveCount(0);
});

test("music audit: pin a note on the draft and keep it after reload", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await newJournal(page, "Song", "Music");
  await expect(page.locator("#stage-audit")).toContainText("Add a draft in step 3");
  await page.locator("#stage-draft").getByTestId("draft-file-input").setInputFiles({ name: SONG.name, mimeType: "audio/wav", buffer: SONG.data });
  const lane = page.locator('#stage-audit .wave-area[data-lane="mix"]');
  await expect(lane).toBeVisible({ timeout: 30_000 });
  // The audit is further down the one page, so bring it into view before using mouse coordinates.
  await lane.scrollIntoViewIfNeeded();
  const box = (await lane.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
  await page.keyboard.press("c");
  await page.locator("#stage-audit").getByLabel("Note", { exact: true }).fill("intro drags");
  await page.waitForTimeout(800);

  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(page.locator("#stage-audit").getByLabel("Note", { exact: true })).toHaveValue("intro drags", { timeout: 30_000 });
  // The audit doesn't offer a library button or its own reference slot.
  await expect(page.locator("#stage-audit").getByRole("button", { name: "← Library" })).toHaveCount(0);
  await expect(page.locator("#stage-audit").getByText("Add a reference track")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("software audit is a plain notes list", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "App", "Software");
  const audit = page.locator("#stage-audit");
  await expect(audit.locator(".wave-area")).toHaveCount(0);
  await audit.getByRole("button", { name: "Add audit note" }).click();
  await audit.getByLabel("Audit note 1", { exact: true }).fill("Onboarding is too long");
  await page.waitForTimeout(800);
  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(page.locator("#stage-audit").getByLabel("Audit note 1", { exact: true })).toHaveValue("Onboarding is too long");
});

const PNG2 = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==", "base64");

test("release toggles between draft and final for a visual project", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await newJournal(page, "Poster", "Visual");
  await page.locator("#stage-draft").getByTestId("draft-file-input").setInputFiles({ name: "v1.png", mimeType: "image/png", buffer: PNG });
  const release = page.locator("#stage-release");
  await release.getByTestId("final-file-input").setInputFiles({ name: "final.png", mimeType: "image/png", buffer: PNG2 });
  await expect(release.getByText("final.png")).toBeVisible();

  const shown = release.getByRole("img", { name: "Final: final.png" });
  await expect(release.getByRole("button", { name: "Final" })).toHaveAttribute("aria-pressed", "true");
  await expect(shown).toBeVisible();
  const finalSrc = await shown.getAttribute("src");
  await release.getByRole("button", { name: "Draft" }).click();
  await expect(release.getByRole("button", { name: "Draft" })).toHaveAttribute("aria-pressed", "true");
  const draftImg = release.getByRole("img", { name: "Draft: v1.png" });
  await expect(draftImg).toBeVisible();
  expect(await draftImg.getAttribute("src")).not.toBe(finalSrc);

  await release.getByLabel("What did you learn?").fill("Less is more");
  await page.waitForTimeout(800);
  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(page.locator("#stage-release").getByLabel("What did you learn?")).toHaveValue("Less is more");
  await expect(page.locator("#stage-release").getByText("final.png")).toBeVisible();
  expect(errors).toEqual([]);
});

test("release toggles between draft and final for music, level matched", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await newJournal(page, "Song", "Music");
  await page.locator("#stage-draft").getByTestId("draft-file-input").setInputFiles({ name: SONG.name, mimeType: "audio/wav", buffer: SONG.data });
  const release = page.locator("#stage-release");
  await expect(release.getByRole("button", { name: "Final", exact: true })).toBeDisabled();
  await release.getByTestId("final-file-input").setInputFiles({ name: SECOND_SONG.name, mimeType: "audio/wav", buffer: SECOND_SONG.data });
  await expect(release.getByText(/Final is .*(louder|quieter|same loudness)/)).toBeVisible({ timeout: 30_000 });
  await release.getByRole("button", { name: "Final", exact: true }).click();
  await expect(release.getByRole("button", { name: "Final", exact: true })).toHaveAttribute("aria-pressed", "true");
  await release.getByRole("button", { name: "Draft", exact: true }).click();
  await expect(release.getByRole("button", { name: "Draft", exact: true })).toHaveAttribute("aria-pressed", "true");
  expect(errors).toEqual([]);
});

test("export then import restores a journal as a copy, audio notes included", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await newJournal(page, "Night drive", "Music");
  await page.getByLabel("The idea").fill("A slow synth piece");
  await page.locator("#stage-draft").getByTestId("draft-file-input").setInputFiles({ name: SONG.name, mimeType: "audio/wav", buffer: SONG.data });
  const lane = page.locator('#stage-audit .wave-area[data-lane="mix"]');
  await expect(lane).toBeVisible({ timeout: 30_000 });
  await lane.scrollIntoViewIfNeeded();
  const box = (await lane.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
  await page.keyboard.press("c");
  await page.locator("#stage-audit").getByLabel("Note", { exact: true }).fill("intro drags");
  await page.waitForTimeout(800);

  const [dl] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export journal" }).click()]);
  expect(dl.suggestedFilename()).toBe("Night drive.journal");
  const bytes = await readFile((await dl.path())!);

  await page.getByRole("button", { name: "← Library" }).click();
  await page.getByTestId("journal-import-input").setInputFiles({ name: "Night drive.journal", mimeType: "application/octet-stream", buffer: bytes });
  await expect(page.locator(".journal-open")).toHaveCount(2, { timeout: 30_000 });
  await expect(page.locator(".journal-open", { hasText: "Night drive (copy)" })).toBeVisible();

  await page.locator(".journal-open", { hasText: "Night drive (copy)" }).click();
  await expect(page.getByLabel("The idea")).toHaveValue("A slow synth piece");
  await expect(page.locator("#stage-draft").getByText("Song.wav")).toBeVisible();
  await expect(page.locator("#stage-audit").getByLabel("Note", { exact: true })).toHaveValue("intro drags", { timeout: 30_000 });
  expect(errors).toEqual([]);
});

test("a file that isn't a journal backup is refused and nothing is added", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("journal-import-input").setInputFiles({ name: "x.journal", mimeType: "application/octet-stream", buffer: Buffer.from('{"hello":1} and some more bytes') });
  await expect(page.locator("p.error")).toContainText("isn't a journal backup");
  await expect(page.locator(".journal-open")).toHaveCount(0);
});

test("a music journal goes from brief to release on one page", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await newJournal(page, "Whole journey", "Music");

  await page.getByLabel("The idea").fill("A slow synth piece");
  await page.locator("#stage-taste").getByLabel("Link address").fill("example.com/mood");
  await page.locator("#stage-taste").getByRole("button", { name: "Add link" }).click();
  await page.locator("#stage-assets").getByRole("button", { name: "Add asset" }).click();
  await page.locator("#stage-assets").getByLabel("Asset name").fill("Pad");
  await page.locator("#stage-assets").getByLabel("Why it's here").fill("Carries the mood");
  await page.locator("#stage-draft").getByTestId("draft-file-input").setInputFiles({ name: SONG.name, mimeType: "audio/wav", buffer: SONG.data });
  await expect(page.locator('#stage-audit .wave-area[data-lane="mix"]')).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Mixdown notes and changes").fill("Less low end");
  await page.locator("#stage-release").getByTestId("final-file-input").setInputFiles({ name: SECOND_SONG.name, mimeType: "audio/wav", buffer: SECOND_SONG.data });
  await expect(page.locator("#stage-release").getByText(/Final is .*(louder|quieter|same loudness)/)).toBeVisible({ timeout: 30_000 });
  await page.locator("#stage-release").getByLabel("What did you learn?").fill("Keep it simple");

  // Every section shows it has something in it.
  await expect(page.getByRole("navigation", { name: "Stages" }).locator(".dot.on")).toHaveCount(7);
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.locator(".journal-open")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("an image over 15 MB is refused with a reason", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "Big", "Visual");
  const taste = page.locator("#stage-taste");
  await taste.getByTestId("taste-file-input").setInputFiles({ name: "huge.png", mimeType: "image/png", buffer: Buffer.alloc(16 * 1024 * 1024) });
  await expect(taste.getByRole("alert")).toContainText("over 15 MB");
  await expect(taste.locator(".taste-card")).toHaveCount(0);
});

test("if the browser clears the draft's audio, the rest of the journal still opens", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "Evicted", "Music");
  await page.getByLabel("The idea").fill("still here");
  await page.locator("#stage-draft").getByTestId("draft-file-input").setInputFiles({ name: SONG.name, mimeType: "audio/wav", buffer: SONG.data });
  await expect(page.locator('#stage-audit .wave-area[data-lane="mix"]')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(800);
  // Simulate the browser clearing stored audio.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const req = indexedDB.open("stem-notes");
        req.onsuccess = () => {
          const tx = req.result.transaction("audio", "readwrite");
          tx.objectStore("audio").clear();
          tx.oncomplete = () => {
            req.result.close();
            resolve();
          };
        };
      }),
  );
  await page.reload();
  await page.locator(".journal-open").first().click();
  await expect(page.getByLabel("The idea")).toHaveValue("still here");
  await expect(page.locator("#stage-audit")).toContainText("cleared this draft", { timeout: 30_000 });
  await expect(page.locator("#stage-draft").getByText("Song.wav")).toBeVisible();
});

test("switching a software journal with a non-audio draft to music doesn't hang the audit", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "Switch", "Software");
  await page.locator("#stage-draft").getByTestId("draft-file-input").setInputFiles({ name: "build.zip", mimeType: "application/zip", buffer: Buffer.from("zip") });
  await expect(page.locator("#stage-draft").getByText("build.zip")).toBeVisible();
  await page.getByRole("radio", { name: /^Music/ }).check();
  await expect(page.locator("#stage-audit")).toContainText("isn't audio");
  await expect(page.locator("#stage-audit")).not.toContainText("Opening the draft");
});

test("a backup with a javascript: link never renders it as a link", async ({ page }) => {
  const j = newJournalFor("Hostile", "visual");
  j.taste = [{ id: "t1", kind: "link", title: "click me", note: "", url: "javascript:alert(1)", createdAt: 1 }];
  const bytes = Buffer.from(await packJournal(j, new Map(), null).arrayBuffer());
  await page.goto("/");
  await page.getByTestId("journal-import-input").setInputFiles({ name: "h.journal", mimeType: "application/octet-stream", buffer: bytes });
  await page.locator(".journal-open", { hasText: "Hostile" }).click();
  await expect(page.locator("#stage-taste").getByText("click me")).toBeVisible();
  await expect(page.locator('#stage-taste a[href^="javascript"]')).toHaveCount(0);
});

test("Tighten up wording follows the project type", async ({ page }) => {
  await page.goto("/");
  await newJournal(page, "Wording", "Music");
  await expect(page.locator("#stage-tighten").getByLabel("Mixdown notes and changes")).toBeVisible();
  await page.getByRole("radio", { name: /^Software/ }).check();
  await expect(page.locator("#stage-tighten").getByLabel("Code changes and fixes")).toBeVisible();
  await page.getByRole("radio", { name: /^Visual/ }).check();
  await expect(page.locator("#stage-tighten").getByLabel("Design redirection")).toBeVisible();
  await page.getByRole("radio", { name: /^Something else/ }).check();
  await expect(page.locator("#stage-tighten").getByLabel("What to change")).toBeVisible();
});

test("release takes screenshots, screen recordings and links", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/");
  await newJournal(page, "Launch", "Software");
  const release = page.locator("#stage-release");
  const board = release.locator(".media-board");

  await board.getByLabel("Link address").fill("example.com/launch");
  await board.getByLabel("Link title").fill("Launch post");
  await board.getByRole("button", { name: "Add link" }).click();
  await expect(board.getByRole("link", { name: "Launch post" })).toHaveAttribute("href", "https://example.com/launch");

  await board.getByTestId("release-file-input").setInputFiles({ name: "shot.png", mimeType: "image/png", buffer: PNG });
  await expect(board.getByRole("img", { name: "shot" })).toBeVisible();
  await board.getByTestId("release-file-input").setInputFiles({ name: "demo.mp4", mimeType: "video/mp4", buffer: Buffer.from("not really a video") });
  await expect(board.locator("video")).toHaveCount(1);

  await board.getByTestId("release-file-input").setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hi") });
  await expect(board.getByRole("alert")).toContainText("Only images, screen recordings, audio, PDFs and links");
  await board.getByLabel("Link address").fill("javascript:alert(1)");
  await board.getByRole("button", { name: "Add link" }).click();
  await expect(board.getByRole("alert")).toContainText("web address");

  await page.waitForTimeout(800);
  await page.reload();
  await page.locator(".journal-open").first().click();
  const again = page.locator("#stage-release .media-board");
  await expect(again.getByRole("link", { name: "Launch post" })).toBeVisible();
  await expect(again.getByRole("img", { name: "shot" })).toBeVisible();
  await expect(again.locator("video")).toHaveCount(1);
  // The mood board is separate from this one.
  await expect(page.locator("#stage-taste .taste-card")).toHaveCount(0);

  await again.getByRole("button", { name: "Delete demo" }).click();
  await expect(again.locator("video")).toHaveCount(0);
  expect(errors).toEqual([]);
});

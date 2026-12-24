import { test } from "node:test";
import assert from "node:assert/strict";
import { fileKey, newJournal, orderStages, safeUrl, STAGES, stageTitles, toolsFor } from "../src/lib/journal.ts";

test("newJournal starts empty, at the moodboard", () => {
  const j = newJournal("Song", "music", 1000);
  assert.equal(j.name, "Song");
  assert.equal(j.type, "music");
  assert.deepEqual(j.brief, { inspiration: "", idea: "", wants: "" });
  assert.deepEqual([j.taste, j.assets, j.auditNotes], [[], [], []]);
  assert.equal(j.draft, null);
  assert.equal(j.final, null);
  assert.equal(j.lastStage, "taste");
  assert.equal(j.createdAt, 1000);
  assert.match(j.id, /^[0-9a-f-]{36}$/);
});

test("by default the brief follows the gathering, and headings are numbered by position", () => {
  assert.deepEqual(stageTitles(STAGES).map((s) => s.title), [
    "1 Moodboard",
    "2 Asset creation",
    "Brief",
    "3 Assemble draft",
    "4 Critical audit",
    "5 Tighten up",
    "6 Release and reflect",
  ]);
});

test("a saved section order survives junk and missing sections", () => {
  const ids = (saved: unknown) => orderStages(saved).map((s) => s.id);
  const all = STAGES.map((s) => s.id);
  assert.deepEqual(ids(null), all);
  assert.deepEqual(ids([...all].reverse()), [...all].reverse());
  assert.deepEqual(ids(["nope", "taste", "taste"]), all);
  assert.deepEqual(ids(all.filter((id) => id !== "brief")), all);
});

test("only music gets the waveform audit", () => {
  assert.equal(toolsFor("music").waveformAudit, true);
  for (const t of ["software", "visual", "other"] as const) assert.equal(toolsFor(t).waveformAudit, false);
  assert.ok(toolsFor("music").draftAccept.includes("audio/*"));
});

test("safeUrl only lets web links through", () => {
  assert.equal(safeUrl("example.com/x"), "https://example.com/x");
  assert.equal(safeUrl("http://a.nz"), "http://a.nz/");
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "", "not a url", "ftp://x.com"]) assert.equal(safeUrl(bad), null, bad);
});

test("fileKey joins the journal id and slot", () => {
  assert.equal(fileKey("j1", "taste/a"), "j1/taste/a");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { fileKey, newJournal, safeUrl, STAGES, toolsFor } from "../src/lib/journal.ts";

test("newJournal starts empty at the brief", () => {
  const j = newJournal("Song", "music", 1000);
  assert.equal(j.name, "Song");
  assert.equal(j.type, "music");
  assert.deepEqual(j.brief, { inspiration: "", idea: "", wants: "" });
  assert.deepEqual([j.taste, j.assets, j.auditNotes], [[], [], []]);
  assert.equal(j.draft, null);
  assert.equal(j.final, null);
  assert.equal(j.lastStage, "brief");
  assert.equal(j.createdAt, 1000);
  assert.match(j.id, /^[0-9a-f-]{36}$/);
});

test("stages run brief then 1 to 6 with the agreed labels", () => {
  assert.deepEqual(STAGES.map((s) => s.step), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(STAGES.map((s) => s.label), [
    "Brief",
    "Taste shopping",
    "Asset creation",
    "Assemble draft",
    "Critical audit",
    "Tighten up",
    "Release and reflect",
  ]);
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

import { test } from "node:test";
import assert from "node:assert/strict";
import { journalToMarkdown, parseJournalMarkdown } from "../src/lib/journalMarkdown.ts";
import { newJournal } from "../src/lib/journal.ts";

const FULL = `---
journal: Midnight Drive
type: music
---

## Brief
### Inspiration
Night drives and
neon.
### Idea
A slow synth track.
### What I want
Warm bass.

## Taste shopping
- [Cool ref](https://example.com/a) - the snare sound
- https://example.com/b

## Asset creation
- Bass line (synth): carries the groove
- Vocal chop

## Critical audit
- [ ] Kick is too loud
- [x] Intro is too long
- Plain note

## Tighten up
Cut the intro.

## Release and reflect
### Links
- [Release page](https://example.com/r) - live now
### Reflection
I learned to leave space.
`;

test("a full file fills every section", () => {
  const { journal, problems } = parseJournalMarkdown(FULL, 5000);
  assert.deepEqual(problems, []);
  assert.equal(journal.name, "Midnight Drive");
  assert.equal(journal.type, "music");
  assert.equal(journal.createdAt, 5000);
  assert.deepEqual(journal.brief, { inspiration: "Night drives and\nneon.", idea: "A slow synth track.", wants: "Warm bass." });
  assert.equal(journal.taste.length, 2);
  assert.deepEqual(
    [journal.taste[0].kind, journal.taste[0].title, journal.taste[0].url, journal.taste[0].note],
    ["link", "Cool ref", "https://example.com/a", "the snare sound"],
  );
  assert.deepEqual([journal.taste[1].title, journal.taste[1].url, journal.taste[1].note], ["https://example.com/b", "https://example.com/b", ""]);
  assert.deepEqual(
    journal.assets.map((a) => [a.name, a.kind, a.why, a.hasFile]),
    [["Bass line", "synth", "carries the groove", false], ["Vocal chop", "other", "", false]],
  );
  assert.deepEqual(journal.auditNotes.map((n) => [n.text, n.resolved]), [["Kick is too loud", false], ["Intro is too long", true], ["Plain note", false]]);
  assert.equal(journal.tighten, "Cut the intro.");
  assert.equal(journal.releaseItems?.length, 1);
  assert.equal(journal.releaseItems?.[0].url, "https://example.com/r");
  assert.equal(journal.reflection, "I learned to leave space.");
});

test("every section is optional and defaults are sensible", () => {
  const { journal, problems } = parseJournalMarkdown("## Tighten up\nDo it.\n");
  assert.deepEqual(problems, []);
  assert.equal(journal.name, "Imported journal");
  assert.equal(journal.type, "other");
  assert.equal(journal.tighten, "Do it.");
  assert.deepEqual(journal.taste, []);
});

test("an unknown type falls back to other and is reported", () => {
  const { journal, problems } = parseJournalMarkdown("---\ntype: podcast\n---\n");
  assert.equal(journal.type, "other");
  assert.equal(problems.length, 1);
  assert.match(problems[0].reason, /type/i);
});

test("headings match loosely", () => {
  const md = "## 1 TASTE SHOPPING\n- [A](https://a.com)\n\n## release & reflect\n### reflection\nHi\n\n## Mixdown notes and changes\nFix it.";
  const { journal, problems } = parseJournalMarkdown(md);
  assert.equal(journal.taste.length, 1);
  assert.equal(journal.reflection, "Hi");
  assert.equal(journal.tighten, "Fix it.");
  assert.deepEqual(problems, []);
});

test("unsafe links are dropped and reported with their line number", () => {
  const { journal, problems } = parseJournalMarkdown("## Taste shopping\n- [Bad](javascript:alert(1))\n- [Good](https://ok.com)\n");
  assert.equal(journal.taste.length, 1);
  assert.equal(problems.length, 1);
  assert.equal(problems[0].line, 2);
});

test("unknown headings and stray text are reported, not dropped silently", () => {
  const md = "Stray line\n\n## Mystery section\nhello\n\n## Taste shopping\nnot a list item\n- [A](https://a.com)\n";
  const { journal, problems } = parseJournalMarkdown(md);
  assert.equal(journal.taste.length, 1);
  assert.deepEqual(problems.map((p) => p.line), [1, 3, 7]);
});

test("headings inside code fences are not headings", () => {
  const md = "## Tighten up\n```\n## Brief\n```\nAfter\n";
  const { journal, problems } = parseJournalMarkdown(md);
  assert.deepEqual(problems, []);
  assert.equal(journal.tighten, "```\n## Brief\n```\nAfter");
});

test("Windows line endings are fine", () => {
  const { journal } = parseJournalMarkdown("---\r\njournal: Song\r\n---\r\n## Tighten up\r\nOne\r\nTwo\r\n");
  assert.equal(journal.name, "Song");
  assert.equal(journal.tighten, "One\nTwo");
});

test("export then import gives the same text", () => {
  const first = parseJournalMarkdown(FULL, 1).journal;
  const again = parseJournalMarkdown(journalToMarkdown(first), 1);
  assert.deepEqual(again.problems, []);
  const strip = (j: typeof first) => ({
    name: j.name,
    type: j.type,
    brief: j.brief,
    taste: j.taste.map((t) => [t.title, t.url, t.note]),
    assets: j.assets.map((a) => [a.name, a.kind, a.why]),
    audit: j.auditNotes.map((n) => [n.text, n.resolved]),
    tighten: j.tighten,
    release: j.releaseItems?.map((t) => [t.title, t.url, t.note]),
    reflection: j.reflection,
  });
  assert.deepEqual(strip(again.journal), strip(first));
});

test("export leaves out sections with nothing in them", () => {
  const md = journalToMarkdown(newJournal("Empty", "software"));
  assert.match(md, /^---\njournal: Empty\ntype: software\n---/);
  assert.doesNotMatch(md, /## Taste shopping/);
});

test("export skips items that are files, not links", () => {
  const j = newJournal("Pics", "visual");
  j.taste.push({ id: "1", kind: "image", title: "photo.png", note: "", createdAt: 1 });
  assert.doesNotMatch(journalToMarkdown(j), /photo\.png/);
});

import { newLayer, newSketch } from "../src/lib/journal.ts";

const sketched = (...sketches: ReturnType<typeof newSketch>[]) => ({ ...newJournal("Song", "music", 1), sketches });

test("a voice sketch is written as an asset-style line", () => {
  const k = { ...newSketch("chorus idea", 1), layers: [newLayer("hum bass", 1), newLayer("melody", 1)] };
  assert.match(journalToMarkdown(sketched(k)), /^## Asset creation\n- Voice sketch chorus idea \(90 BPM, 4 bars\): hum bass, melody$/m);
});

test("a sketch with the click off says no click, and with no layers has no colon part", () => {
  const k = { ...newSketch("free", 1), bpm: 100, click: false };
  assert.match(journalToMarkdown(sketched(k)), /^- Voice sketch free \(100 BPM, 4 bars, no click\)$/m);
});

test("sketches come after the assets and read back as plain assets without problems", () => {
  const k = { ...newSketch("chorus idea", 1), layers: [newLayer("hum bass", 1)] };
  const j = { ...sketched(k), assets: [{ id: "a", name: "Kick", kind: "audio", why: "punch", hasFile: false, createdAt: 1 }] };
  const md = journalToMarkdown(j);
  assert.ok(md.indexOf("- Kick") < md.indexOf("- Voice sketch"));
  const { journal, problems } = parseJournalMarkdown(md);
  assert.deepEqual(problems, []);
  assert.deepEqual(journal.assets.map((a) => a.name), ["Kick", "Voice sketch chorus idea"]);
  assert.equal(journal.sketches, undefined, "audio and settings stay in the app");
});

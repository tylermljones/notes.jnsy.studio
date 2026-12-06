import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildNotesFile,
  decodeLinkHash,
  encodeLinkHash,
  formatStamp,
  markerLabel,
  markersMidi,
  matchStems,
  mergeNotes,
  notesAsText,
  NotesFileError,
  parseNotesFile,
  PPQ,
  sessionMatchScore,
  type NotesFile,
} from "../src/lib/exchange.ts";
import type { Note, Project, Stem } from "../src/lib/db.ts";

const analysis = (duration: number) => ({ duration }) as unknown as Stem["analysis"];

function stem(id: string, name: string, order: number, fileName = `${name}.wav`): Stem {
  return { id, name, fileName, kind: "other", order, channels: 2, analysis: analysis(180), muted: false, soloed: false, volumeDb: 0 };
}

function note(id: string, start: number, text: string, stemId: string | null = null, extra: Partial<Note> = {}): Note {
  return { id, start, end: null, text, resolved: false, createdAt: 1, stemId, ...extra };
}

const project: Project = {
  id: "p1",
  name: "Night Drive",
  createdAt: 1,
  updatedAt: 2,
  stems: [stem("s-vox", "vox", 1), stem("s-bass", "bass", 0)],
  mix: analysis(183.4),
  notes: [
    note("n2", 65, "Bass too loud\nespecially the low E", "s-bass", { end: 72.4 }),
    note("n1", 12.3, "Intro’s great — keep it", null, { resolved: true }),
    note("n3", 120, "S’s are harsh", "s-vox"),
  ],
};

test("buildNotesFile: sorted stems and notes, no audio or analysis", () => {
  const f = buildNotesFile(project, 99);
  assert.equal(f.format, "stem-notes");
  assert.equal(f.version, 1);
  assert.equal(f.session.duration, 183.4);
  assert.deepEqual(f.session.stems.map((s) => s.name), ["bass", "vox"]);
  assert.deepEqual(f.notes.map((n) => n.id), ["n1", "n2", "n3"]);
  assert.ok(!JSON.stringify(f).includes("analysis"));
});

test("parseNotesFile: round trip and rejects", () => {
  const f = buildNotesFile(project, 99);
  assert.deepEqual(parseNotesFile(JSON.stringify(f)), f);
  assert.throws(() => parseNotesFile("not json"), NotesFileError);
  assert.throws(() => parseNotesFile({ format: "other" }), NotesFileError);
  assert.throws(() => parseNotesFile({ format: "stem-notes", version: 99 }), /newer/);
});

test("parseNotesFile: drops broken notes and fixes bad ranges", () => {
  const f = parseNotesFile({
    format: "stem-notes",
    version: 1,
    session: { name: "x", duration: 10, stems: [] },
    notes: [{ id: "a", start: 5, end: 2, text: "t" }, { start: 1 }, { id: "b", start: -1, resolved: "yes" }],
  });
  assert.deepEqual(f.notes.map((n) => [n.id, n.start, n.end, n.resolved]), [["a", 5, null, false], ["b", 0, null, false]]);
});

test("matchStems: by id, then name, then file name; each used once", () => {
  const other = { stems: [stem("x1", "Vox", 0, "lead.wav"), stem("x2", "low end", 1, "bass.wav"), stem("x3", "keys", 2)] };
  const f = buildNotesFile(project);
  const m = matchStems([...f.session.stems, { id: "s-pad", name: "pad", fileName: "pad.wav", kind: "other", duration: 1 }], other);
  assert.equal(m.get("s-vox"), "x1"); // name, case ignored
  assert.equal(m.get("s-bass"), "x2"); // file name
  assert.equal(m.get("s-pad"), null);
});

test("mergeNotes: adds new, updates done and text, never duplicates or deletes", () => {
  const f = buildNotesFile(project);
  const target = { stems: [stem("v", "vox", 0)], notes: [note("n3", 120, "S’s are harsh", "v"), note("local", 5, "mine")] };
  const first = mergeNotes(target, f);
  assert.equal(first.added, 2);
  assert.equal(first.updated, 0);
  assert.equal(first.movedToMix, 1); // the bass note: no bass stem here
  assert.deepEqual(first.notes.map((n) => [n.id, n.stemId]), [["local", null], ["n1", null], ["n2", null], ["n3", "v"]]);

  // Same file again: nothing changes.
  const again = mergeNotes({ ...target, notes: first.notes }, f);
  assert.equal(again.added + again.updated, 0);
  assert.equal(again.notes.length, 4);

  // A reply that ticks a note off updates it.
  const reply: NotesFile = { ...f, notes: f.notes.map((n) => (n.id === "n3" ? { ...n, resolved: true } : n)) };
  const after = mergeNotes({ ...target, notes: first.notes }, reply);
  assert.equal(after.updated, 1);
  assert.equal(after.notes.find((n) => n.id === "n3")!.resolved, true);
});

test("sessionMatchScore: same id wins, else length then name", () => {
  const f = buildNotesFile(project);
  assert.equal(sessionMatchScore({ id: "p1", name: "?", duration: 1, stemCount: 1 }, f), 1);
  assert.equal(sessionMatchScore({ id: "q", name: "Night Drive", duration: 100, stemCount: 2 }, f), 0);
  const close = sessionMatchScore({ id: "q", name: "night drive", duration: 183.2, stemCount: 2 }, f);
  const lengthOnly = sessionMatchScore({ id: "q", name: "other", duration: 183.2, stemCount: 5 }, f);
  assert.ok(close > lengthOnly && lengthOnly > 0);
});

test("share link: round trip, short, and damaged links say so", async () => {
  const f = buildNotesFile(project);
  const hash = await encodeLinkHash(f);
  assert.match(hash, /^notes=[A-Za-z0-9_-]+$/);
  assert.ok(hash.length < JSON.stringify(f).length);
  assert.deepEqual(await decodeLinkHash(`#${hash}`), f);
  assert.equal(await decodeLinkHash("#something-else"), null);
  await assert.rejects(decodeLinkHash(hash.slice(0, hash.length - 20)), NotesFileError);
});

test("share link: fifty notes still fit comfortably", async () => {
  const many: Project = {
    ...project,
    notes: Array.from({ length: 50 }, (_, i) => note(crypto.randomUUID(), i * 3.7, `Note ${i}: the snare is a bit boxy around here`, "s-vox")),
  };
  const hash = await encodeLinkHash(buildNotesFile(many));
  assert.ok(hash.length < 8000, `link was ${hash.length} characters`);
});

test("formatStamp", () => {
  assert.equal(formatStamp(0), "0:00.0");
  assert.equal(formatStamp(65.27), "1:05.2");
  assert.equal(formatStamp(3725.5), "1:02:05.5");
});

test("notesAsText: numbered like the editor, ranges, multi-line, done, open only", () => {
  const f = buildNotesFile(project);
  const text = notesAsText(f);
  assert.equal(
    text,
    [
      "Night Drive · 3:03 · 2 open of 3",
      "",
      "1. 0:12.3 · mix · Intro’s great — keep it (done)",
      "2. 1:05.0–1:12.4 · bass · Bass too loud",
      "   especially the low E",
      "3. 2:00.0 · vox · S’s are harsh",
      "",
    ].join("\n"),
  );
  const open = notesAsText(f, { openOnly: true });
  assert.ok(!open.includes("Intro"));
  assert.ok(open.includes("3. 2:00.0")); // numbers stay the same as in the editor
});

test("markerLabel: one plain line, short", () => {
  assert.equal(markerLabel(3, "vox", "S’s are “harsh” — fix\n  please"), `3 vox: S's are "harsh" - fix please`);
  assert.equal(markerLabel(1, "mix", "x".repeat(100)).length, 64);
  assert.equal(markerLabel(1, "mix", "  "), "1 mix: (no text)");
});

/** Minimal MIDI reader: absolute tick and text of every marker, plus the tempo. */
function readMidi(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer);
  assert.equal(new TextDecoder().decode(bytes.subarray(0, 4)), "MThd");
  assert.equal(v.getUint16(8), 0); // format 0
  assert.equal(v.getUint16(12), PPQ);
  assert.equal(new TextDecoder().decode(bytes.subarray(14, 18)), "MTrk");
  const end = 22 + v.getUint32(18);
  assert.equal(end, bytes.length);
  let i = 22;
  let tick = 0;
  let tempo = 0;
  const markers: { tick: number; text: string }[] = [];
  const readVar = () => {
    let n = 0;
    for (;;) {
      const b = bytes[i++];
      n = (n << 7) | (b & 0x7f);
      if (!(b & 0x80)) return n;
    }
  };
  while (i < end) {
    tick += readVar();
    assert.equal(bytes[i++], 0xff, "only meta events");
    const type = bytes[i++];
    const len = readVar();
    const data = bytes.subarray(i, i + len);
    i += len;
    if (type === 0x51) tempo = (data[0] << 16) | (data[1] << 8) | data[2];
    if (type === 0x06) markers.push({ tick, text: new TextDecoder().decode(data) });
    if (type === 0x2f) assert.equal(i, end);
  }
  return { tempo, markers };
}

test("markersMidi: valid file, markers on time at the project tempo", () => {
  const f = buildNotesFile(project);
  const { tempo, markers } = readMidi(markersMidi(f, { bpm: 120, startBar: 1, openOnly: false }));
  assert.equal(tempo, 500_000);
  // 120 bpm: 2 beats a second.
  assert.deepEqual(
    markers.map((m) => [m.tick / (2 * PPQ), m.text]),
    [
      [12.3, "1 mix: Intro's great - keep it"],
      [65, "2 bass: Bass too loud especially the low E"],
      [120, "3 vox: S's are harsh"],
    ],
  );
});

test("markersMidi: other tempo, start bar and open only", () => {
  const f = buildNotesFile(project);
  const { tempo, markers } = readMidi(markersMidi(f, { bpm: 90, startBar: 5, openOnly: true }));
  assert.equal(tempo, Math.round(60_000_000 / 90));
  const offset = 4 * 4 * PPQ; // bar 5 = 16 beats in
  assert.deepEqual(markers.map((m) => m.text.split(":")[0]), ["2 bass", "3 vox"]);
  assert.equal(markers[0].tick, offset + Math.round(65 * 1.5 * PPQ));
});

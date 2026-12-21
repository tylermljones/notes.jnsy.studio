import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyLibrary, type LibraryDoc } from "../src/lib/library.ts";
import { mergeLibrary } from "../src/lib/libraryMerge.ts";
import { newJournal, type Journal, type TasteItem } from "../src/lib/journal.ts";
import type { Group } from "../src/lib/journalGroups.ts";

const T0 = Date.UTC(2026, 11, 1, 10, 5);
const T1 = Date.UTC(2026, 11, 2, 11, 30);
const T2 = Date.UTC(2026, 11, 3, 9, 0);

const journal = (extra: Partial<Journal> = {}): Journal => ({ ...newJournal("Night Drive", "music", T0), id: "j1", updatedAt: T0, ...extra });
const group = (extra: Partial<Group> = {}): Group => ({ id: "g1", name: "Album", description: "", order: 0, createdAt: T0, updatedAt: T0, ...extra });
const item = (id: string, extra: Partial<TasteItem> = {}): TasteItem => ({ id, kind: "link", title: id, note: "", createdAt: 1, ...extra });
const doc = (journals: Journal[] = [], groups: Group[] = []): LibraryDoc => {
  const d = emptyLibrary();
  for (const j of journals) d.journals[j.id] = j;
  for (const g of groups) d.groups[g.id] = g;
  return d;
};
let n = 0;
const opts = { newId: () => `new-${++n}` };

test("identical sides return an equal doc", () => {
  const d = doc([journal({ taste: [item("t1")] })], [group()]);
  assert.deepEqual(mergeLibrary(d, structuredClone(d), structuredClone(d), opts), d);
  assert.deepEqual(mergeLibrary(null, d, structuredClone(d), opts), d);
});

test("one-sided journal edit is taken, either way round", () => {
  const base = doc([journal()]);
  const edited = doc([journal({ name: "Renamed", updatedAt: T1 })]);
  assert.equal(mergeLibrary(base, edited, base, opts).journals.j1.name, "Renamed");
  assert.equal(mergeLibrary(base, base, edited, opts).journals.j1.name, "Renamed");
});

test("journal added on one side is kept", () => {
  const base = doc();
  const added = doc([journal()]);
  assert.deepEqual(Object.keys(mergeLibrary(base, added, base, opts).journals), ["j1"]);
  assert.deepEqual(Object.keys(mergeLibrary(base, base, added, opts).journals), ["j1"]);
});

test("null base is treated as empty", () => {
  const out = mergeLibrary(null, doc([journal({ id: "a" })]), doc([journal({ id: "b" })]), opts);
  assert.deepEqual(Object.keys(out.journals), ["a", "b"]);
});

test("journal deleted on one side and untouched on the other is deleted", () => {
  const base = doc([journal()]);
  assert.deepEqual(mergeLibrary(base, doc(), base, opts).journals, {});
  assert.deepEqual(mergeLibrary(base, base, doc(), opts).journals, {});
});

test("journal deleted on one side but edited on the other comes back", () => {
  const base = doc([journal()]);
  const edited = doc([journal({ tighten: "cut intro", updatedAt: T1 })]);
  assert.equal(mergeLibrary(base, doc(), edited, opts).journals.j1.tighten, "cut intro");
  assert.equal(mergeLibrary(base, edited, doc(), opts).journals.j1.tighten, "cut intro");
});

test("single value changed on both sides: later updatedAt wins, tie goes to remote", () => {
  const base = doc([journal()]);
  const local = doc([journal({ name: "Local", updatedAt: T2 })]);
  const remote = doc([journal({ name: "Remote", updatedAt: T1 })]);
  const out = mergeLibrary(base, local, remote, opts).journals.j1;
  assert.equal(out.name, "Local");
  assert.equal(out.updatedAt, T2);
  const tie = mergeLibrary(base, doc([journal({ name: "Local", updatedAt: T1 })]), remote, opts).journals.j1;
  assert.equal(tie.name, "Remote");
});

test("different single values on different sides both survive", () => {
  const base = doc([journal({ groupId: null })], [group()]);
  const local = doc([journal({ name: "Local", groupId: null, updatedAt: T1 })], [group()]);
  const remote = doc([journal({ groupId: "g1", order: 4, updatedAt: T2 })], [group()]);
  const out = mergeLibrary(base, local, remote, opts).journals.j1;
  assert.equal(out.name, "Local");
  assert.equal(out.groupId, "g1");
  assert.equal(out.order, 4);
  assert.equal(out.updatedAt, T2);
});

test("same brief field edited on both sides keeps both texts, later in place", () => {
  const base = doc([journal({ brief: { inspiration: "", idea: "slow", wants: "" } })]);
  const local = doc([journal({ brief: { inspiration: "", idea: "fast", wants: "" }, updatedAt: T1 })]);
  const remote = doc([journal({ brief: { inspiration: "", idea: "floaty", wants: "" }, updatedAt: T2 })]);
  const out = mergeLibrary(base, local, remote, opts).journals.j1;
  assert.equal(out.brief.idea, "floaty\n\nOther version (2026-12-02 11:30 UTC)\nfast");
  // Reverse: local is later, so the remote text is appended with the remote time.
  const out2 = mergeLibrary(base, remote, local, opts).journals.j1;
  assert.equal(out2.brief.idea, "floaty\n\nOther version (2026-12-02 11:30 UTC)\nfast");
});

test("free text edited on one side only is taken without a marker", () => {
  const base = doc([journal({ reflection: "a" })]);
  const out = mergeLibrary(base, doc([journal({ reflection: "b", updatedAt: T1 })]), doc([journal({ reflection: "a", tighten: "x", updatedAt: T2 })]), opts).journals.j1;
  assert.equal(out.reflection, "b");
  assert.equal(out.tighten, "x");
});

test("no marker when the other text is empty or equal", () => {
  const base = doc([journal({ tighten: "a" })]);
  const emptied = mergeLibrary(base, doc([journal({ tighten: "", updatedAt: T1 })]), doc([journal({ tighten: "b", updatedAt: T2 })]), opts).journals.j1;
  assert.equal(emptied.tighten, "b");
  const same = mergeLibrary(base, doc([journal({ tighten: "c", updatedAt: T1 })]), doc([journal({ tighten: "c", updatedAt: T2 })]), opts).journals.j1;
  assert.equal(same.tighten, "c");
});

const withTaste = (items: TasteItem[], updatedAt = T0) => doc([journal({ taste: items, updatedAt })]);

test("list item added on each side: both kept, local order then remote-only", () => {
  const base = withTaste([item("a")]);
  const out = mergeLibrary(base, withTaste([item("a"), item("l")], T1), withTaste([item("a"), item("r")], T1), opts).journals.j1.taste;
  assert.deepEqual(out.map((t) => t.id), ["a", "l", "r"]);
});

test("list item edited on one side takes that edit", () => {
  const base = withTaste([item("a")]);
  const edited = withTaste([item("a", { note: "hi" })], T1);
  assert.equal(mergeLibrary(base, edited, base, opts).journals.j1.taste[0].note, "hi");
  assert.equal(mergeLibrary(base, base, edited, opts).journals.j1.taste[0].note, "hi");
});

test("list item deleted on one side and untouched on the other is deleted", () => {
  const base = withTaste([item("a"), item("b")]);
  const gone = withTaste([item("b")], T1);
  assert.deepEqual(mergeLibrary(base, gone, base, opts).journals.j1.taste.map((t) => t.id), ["b"]);
  assert.deepEqual(mergeLibrary(base, base, gone, opts).journals.j1.taste.map((t) => t.id), ["b"]);
});

test("list item deleted on one side but edited on the other comes back", () => {
  const base = withTaste([item("a")]);
  const edited = withTaste([item("a", { note: "keep me" })], T1);
  const gone = withTaste([], T1);
  assert.equal(mergeLibrary(base, gone, edited, opts).journals.j1.taste[0].note, "keep me");
  assert.equal(mergeLibrary(base, edited, gone, opts).journals.j1.taste[0].note, "keep me");
});

test("list item changed on both sides: later kept, other becomes a copy with a new id", () => {
  const base = withTaste([item("a", { title: "A" })]);
  const local = withTaste([item("a", { title: "A local" })], T1);
  const remote = withTaste([item("a", { title: "A remote" })], T2);
  const out = mergeLibrary(base, local, remote, { newId: () => "copy-1" }).journals.j1.taste;
  assert.equal(out.length, 2);
  assert.equal(out[0].id, "a");
  assert.equal(out[0].title, "A remote");
  assert.equal(out[1].id, "copy-1");
  assert.equal(out[1].title, "A local (other version)");
});

test("other list kinds use their own title field and releaseItems may be missing", () => {
  const asset = (name: string) => ({ id: "s1", name, kind: "audio", why: "", hasFile: false, createdAt: 1 });
  const note = (text: string) => ({ id: "n1", text, resolved: false, createdAt: 1 });
  const base = doc([journal({ assets: [asset("K")], auditNotes: [note("N")] })]);
  const local = doc([journal({ assets: [asset("K1")], auditNotes: [note("N1")], releaseItems: [item("r1")], updatedAt: T1 })]);
  const remote = doc([journal({ assets: [asset("K2")], auditNotes: [note("N2")], updatedAt: T2 })]);
  const out = mergeLibrary(base, local, remote, { newId: () => "c" }).journals.j1;
  assert.equal(out.assets[1].name, "K1 (other version)");
  assert.equal(out.auditNotes[1].text, "N1 (other version)");
  assert.deepEqual(out.releaseItems?.map((t) => t.id), ["r1"]);
});

test("equality ignores key order", () => {
  const base = withTaste([item("a")]);
  const reordered = withTaste([{ createdAt: 1, note: "", title: "a", kind: "link", id: "a" }], T1);
  const out = mergeLibrary(base, reordered, base, opts);
  assert.equal(out.journals.j1.taste.length, 1);
});

test("group one-sided edit, both-changed later wins, delete vs edit", () => {
  const base = doc([], [group()]);
  const renamed = doc([], [group({ name: "EP", updatedAt: T1 })]);
  assert.equal(mergeLibrary(base, renamed, base, opts).groups.g1.name, "EP");
  const local = doc([], [group({ name: "Local", updatedAt: T2 })]);
  const both = mergeLibrary(base, local, renamed, opts).groups.g1;
  assert.equal(both.name, "Local");
  assert.equal(both.updatedAt, T2);
  const edited = doc([], [group({ description: "kept", updatedAt: T1 })]);
  assert.equal(mergeLibrary(base, doc(), edited, opts).groups.g1.description, "kept");
  assert.deepEqual(mergeLibrary(base, doc(), base, opts).groups, {});
});

test("deleting a group ungroups journals that pointed at it", () => {
  const base = doc([journal({ groupId: "g1" })], [group()]);
  const out = mergeLibrary(base, base, doc([journal({ groupId: "g1" })]), opts);
  assert.deepEqual(out.groups, {});
  assert.equal(out.journals.j1.groupId, null);
});

import { newLayer, newSketch, type Sketch } from "../src/lib/journal.ts";

const layer = (id: string, extra = {}) => ({ ...newLayer(id, 1), id, fileElsewhere: true as const, ...extra });
const sketch = (extra: Partial<Sketch> = {}): Sketch => ({ ...newSketch("idea", 1), id: "k1", layers: [layer("l1")], ...extra });
const mergedSketches = (base: LibraryDoc | null, l: LibraryDoc, r: LibraryDoc) => mergeLibrary(base, l, r, opts).journals.j1.sketches;

test("sketches: identical sides give an equal doc, and none stays none", () => {
  const d = doc([journal({ sketches: [sketch()] })]);
  assert.deepEqual(mergeLibrary(d, structuredClone(d), structuredClone(d), opts), d);
  const plain = doc([journal()]);
  const out = mergeLibrary(plain, structuredClone(plain), structuredClone(plain), opts);
  assert.equal("sketches" in out.journals.j1, false);
});

test("sketches: a one-sided edit is taken, either way round", () => {
  const base = doc([journal({ sketches: [sketch()] })]);
  const edited = doc([journal({ updatedAt: T1, sketches: [sketch({ bpm: 120, layers: [layer("l1", { volumeDb: -6 })] })] })]);
  for (const out of [mergedSketches(base, edited, base), mergedSketches(base, base, edited)]) {
    assert.equal(out?.[0].bpm, 120);
    assert.equal(out?.[0].layers[0].volumeDb, -6);
  }
});

test("sketches: one added on one side is kept, and the first side to get one adds the field", () => {
  const base = doc([journal()]);
  const added = doc([journal({ updatedAt: T1, sketches: [sketch()] })]);
  assert.deepEqual(mergedSketches(base, added, base)?.map((k) => k.id), ["k1"]);
  assert.deepEqual(mergedSketches(base, base, added)?.map((k) => k.id), ["k1"]);
});

test("sketches: different layers added on both sides keep both, with no copies", () => {
  const base = doc([journal({ sketches: [sketch()] })]);
  const a = doc([journal({ updatedAt: T1, sketches: [sketch({ layers: [layer("l1"), layer("la")] })] })]);
  const b = doc([journal({ updatedAt: T2, sketches: [sketch({ layers: [layer("l1"), layer("lb")] })] })]);
  const out = mergedSketches(base, a, b)!;
  assert.equal(out.length, 1);
  assert.deepEqual(out[0].layers.map((l) => l.id).sort(), ["l1", "la", "lb"]);
});

test("sketches: the same layer edited on both sides, the later journal wins", () => {
  const base = doc([journal({ sketches: [sketch()] })]);
  const a = doc([journal({ updatedAt: T1, sketches: [sketch({ layers: [layer("l1", { name: "from a" })] })] })]);
  const b = doc([journal({ updatedAt: T2, sketches: [sketch({ layers: [layer("l1", { name: "from b" })] })] })]);
  assert.equal(mergedSketches(base, a, b)![0].layers[0].name, "from b");
  assert.equal(mergedSketches(base, b, a)![0].layers[0].name, "from b");
});

test("sketches: a layer deleted on one side but edited on the other is kept", () => {
  const base = doc([journal({ sketches: [sketch({ layers: [layer("l1"), layer("l2")] })] })]);
  const deleted = doc([journal({ updatedAt: T1, sketches: [sketch({ layers: [layer("l1")] })] })]);
  const edited = doc([journal({ updatedAt: T2, sketches: [sketch({ layers: [layer("l1"), layer("l2", { muted: true })] })] })]);
  const out = mergedSketches(base, deleted, edited)![0].layers;
  assert.deepEqual(out.map((l) => l.id), ["l1", "l2"]);
  assert.equal(out[1].muted, true);
  // Deleted on one side and untouched on the other really goes.
  assert.deepEqual(mergedSketches(base, deleted, base)![0].layers.map((l) => l.id), ["l1"]);
});

test("sketches: a clash on a setting takes the later journal's value, other settings follow their own side", () => {
  const base = doc([journal({ sketches: [sketch()] })]);
  const a = doc([journal({ updatedAt: T1, sketches: [sketch({ bpm: 100, name: "renamed" })] })]);
  const b = doc([journal({ updatedAt: T2, sketches: [sketch({ bpm: 140 })] })]);
  const out = mergedSketches(base, a, b)![0];
  assert.equal(out.bpm, 140);
  assert.equal(out.name, "renamed");
});

test("sketches: loopSeconds is merged and dropped when unset", () => {
  const base = doc([journal({ sketches: [sketch({ click: false })] })]);
  const a = doc([journal({ updatedAt: T1, sketches: [sketch({ click: false, loopSeconds: 3.5 })] })]);
  assert.equal(mergedSketches(base, a, base)![0].loopSeconds, 3.5);
  const out = mergedSketches(base, base, structuredClone(base))![0];
  assert.equal("loopSeconds" in out, false);
});

test("sketches: a sketch deleted on one side but edited on the other is kept", () => {
  const base = doc([journal({ sketches: [sketch()] })]);
  const deleted = doc([journal({ updatedAt: T1, sketches: [] })]);
  const edited = doc([journal({ updatedAt: T2, sketches: [sketch({ bars: 8 })] })]);
  assert.equal(mergedSketches(base, deleted, edited)![0].bars, 8);
  assert.deepEqual(mergedSketches(base, deleted, base), []);
});

test("sketches: the click and the notes merge like ordinary settings, even with layers", () => {
  const base = doc([journal({ sketches: [sketch({ layers: [layer("l1")] })] })]);
  const clickOff = doc([journal({ updatedAt: T1, sketches: [sketch({ click: false, layers: [layer("l1")] })] })]);
  const noted = doc([journal({ updatedAt: T2, sketches: [sketch({ notes: "verse hum", layers: [layer("l1")] })] })]);
  const out = mergedSketches(base, clickOff, noted)![0];
  assert.equal(out.click, false);
  assert.equal(out.notes, "verse hum");
  assert.equal("notes" in mergedSketches(base, base, structuredClone(base))![0], false); // empty notes leave no key
});

test("sketches: a side with layers keeps its timing even if the other side (no layers) changed it", () => {
  // BPM and bars are locked once there is a layer, so the layers' audio only fits the timing they were recorded with.
  const base = doc([journal({ sketches: [sketch({ layers: [] })] })]);
  const withLayer = doc([journal({ updatedAt: T1, sketches: [sketch({ bpm: 90, layers: [layer("l1")] })] })]);
  const retimed = doc([journal({ updatedAt: T2, sketches: [sketch({ bpm: 120, bars: 2, click: false, layers: [] })] })]);
  for (const out of [mergedSketches(base, withLayer, retimed), mergedSketches(base, retimed, withLayer)]) {
    assert.equal(out![0].bpm, 90);
    assert.equal(out![0].bars, 4);
    assert.deepEqual(out![0].layers.map((l) => l.id), ["l1"]);
  }
});

test("sketches: with layers on both sides and different setups, the side with the older first layer wins", () => {
  const base = doc([journal({ sketches: [sketch({ click: false, layers: [] })] })]);
  const older = doc([journal({ updatedAt: T1, sketches: [sketch({ click: false, loopSeconds: 2, layers: [layer("la", { createdAt: 100 })] })] })]);
  const newer = doc([journal({ updatedAt: T2, sketches: [sketch({ click: false, loopSeconds: 5, layers: [layer("lb", { createdAt: 200 })] })] })]);
  for (const out of [mergedSketches(base, older, newer), mergedSketches(base, newer, older)]) {
    assert.equal(out![0].loopSeconds, 2);
    assert.deepEqual(out![0].layers.map((l) => l.id).sort(), ["la", "lb"]);
  }
  // Equal ages: the later journal wins.
  const tieA = doc([journal({ updatedAt: T1, sketches: [sketch({ click: false, loopSeconds: 2, layers: [layer("la", { createdAt: 100 })] })] })]);
  const tieB = doc([journal({ updatedAt: T2, sketches: [sketch({ click: false, loopSeconds: 5, layers: [layer("lb", { createdAt: 100 })] })] })]);
  assert.equal(mergedSketches(base, tieA, tieB)![0].loopSeconds, 5);
  assert.equal(mergedSketches(base, tieB, tieA)![0].loopSeconds, 5);
});

test("sketches: if every layer ends up deleted, the setup is unlocked and the side that changed it wins", () => {
  const base = doc([journal({ sketches: [sketch({ bpm: 90 })] })]);
  const cleared = doc([journal({ updatedAt: T1, sketches: [sketch({ bpm: 120, layers: [] })] })]);
  assert.equal(mergedSketches(base, cleared, base)![0].bpm, 120);
  assert.equal(mergedSketches(base, base, cleared)![0].bpm, 120);
});

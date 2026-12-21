// Three-way merge of two journal libraries, in the style of `mergeNotes3` in live.ts.
//
// `base` is the copy both sides last agreed on, which is how a deletion is told apart from "never had it".
// Nothing the person typed is dropped: a clash on free text keeps both versions, a clash on a list item
// keeps both items. Pure (no browser APIs), so it runs in Node tests.

import type { Journal, Sketch } from "./journal.ts";
import type { Group } from "./journalGroups.ts";
import { emptyLibrary, type LibraryDoc } from "./library.ts";

export type MergeOptions = { newId?: () => string };

// JSON.stringify depends on key order, which can differ between devices, so sort keys first.
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
const same = (a: unknown, b: unknown) => canon(a) === canon(b);

/**
 * Decide each keyed thing the way mergeNotes3 does. `both` handles the one case that needs real work:
 * present on both sides and changed on both. Order is local order, then remote-only items.
 */
function mergeKeyed<T extends { id: string }>(base: T[], local: T[], remote: T[], both: (l: T, r: T, b: T | undefined) => T[]): T[] {
  const B = new Map(base.map((x) => [x.id, x]));
  const L = new Map(local.map((x) => [x.id, x]));
  const R = new Map(remote.map((x) => [x.id, x]));
  const out: T[] = [];
  for (const id of new Set([...L.keys(), ...R.keys()])) {
    const b = B.get(id);
    const l = L.get(id);
    const r = R.get(id);
    const lChanged = !b ? !!l : !l || !same(l, b);
    const rChanged = !b ? !!r : !r || !same(r, b);
    if (!lChanged) out.push(...(r ? [r] : [])); // only the remote side moved (or nothing did)
    else if (!rChanged) out.push(...(l ? [l] : []));
    else if (!l) out.push(...(r ? [r] : [])); // deleted here, edited there: keep the edit
    else if (!r) out.push(l); // edited here, deleted there: keep the edit
    else if (same(l, r)) out.push(l);
    else out.push(...both(l, r, b));
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, "0");
const stamp = (ms: number) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
};

type Side<T> = { value: T; updatedAt: number };

/** Single value: whichever side moved from the base takes it; if both did, the later journal wins. */
function pickValue<T>(b: T | undefined, hasBase: boolean, local: Side<T>, remote: Side<T>): T {
  if (same(local.value, remote.value)) return local.value;
  if (hasBase && same(local.value, b)) return remote.value;
  if (hasBase && same(remote.value, b)) return local.value;
  return local.updatedAt > remote.updatedAt ? local.value : remote.value;
}

/** Free text: as pickValue, but when both changed the loser is appended instead of dropped. */
function pickText(b: string | undefined, hasBase: boolean, local: Side<string>, remote: Side<string>): string {
  if (local.value === remote.value) return local.value;
  if (hasBase && local.value === b) return remote.value;
  if (hasBase && remote.value === b) return local.value;
  const [win, lose] = local.updatedAt > remote.updatedAt ? [local, remote] : [remote, local];
  if (!lose.value) return win.value;
  return `${win.value}\n\nOther version (${stamp(lose.updatedAt)})\n${lose.value}`;
}

type Titled = { id: string };

/** Lists of items matched by id. The other side of a double edit survives as a copy so neither edit is lost. */
function mergeItems<T extends Titled>(base: T[], local: T[], remote: T[], laterIsLocal: boolean, titleKey: keyof T, newId: () => string): T[] {
  return mergeKeyed(base, local, remote, (l, r) => {
    const [win, lose] = laterIsLocal ? [l, r] : [r, l];
    return [win, { ...lose, id: newId(), [titleKey]: `${String(lose[titleKey])} (other version)` }];
  });
}

/**
 * Sketches by id. The name follows pickValue (the later journal wins a double edit), the setup follows its
 * layers (see below), and layers merge
 * by id with the later side winning a clash. No "(other version)" copy: it would get a new id and lose the
 * link to its audio bytes.
 */
function mergeSketches(base: Sketch[], local: Sketch[], remote: Sketch[], localUpdated: number, remoteUpdated: number): Sketch[] {
  return mergeKeyed(base, local, remote, (l, r, b) => {
    const hasBase = !!b;
    const value = <K extends "name" | "bpm" | "bars" | "click" | "loopSeconds">(k: K) =>
      pickValue(b?.[k], hasBase, { value: l[k], updatedAt: localUpdated }, { value: r[k], updatedAt: remoteUpdated });
    const laterIsLocal = localUpdated > remoteUpdated;
    const layers = mergeKeyed(b?.layers ?? [], l.layers, r.layers, (ll, rl) => [laterIsLocal ? ll : rl]);
    // The timing (BPM, bars, loop length) is locked while there are layers, because their audio only
    // fits the timing it was recorded with. So a side that has layers keeps its timing whatever the other
    // side did. The click is only a sound, so it merges like any setting. If both have layers, the older first layer wins (the later journal on a tie).
    // With no layers left after the merge the setup is unlocked, so it merges like any setting.
    const first = (s: Sketch) => Math.min(...s.layers.map((x) => x.createdAt));
    const setupSide: Sketch | null =
      layers.length === 0 ? null
      : l.layers.length === 0 ? r
      : r.layers.length === 0 ? l
      : first(l) !== first(r) ? (first(l) < first(r) ? l : r)
      : laterIsLocal ? l : r;
    const setup = <K extends "bpm" | "bars" | "loopSeconds">(k: K) => (setupSide ? setupSide[k] : value(k));
    const out: Sketch = {
      ...(laterIsLocal ? l : r),
      name: value("name"),
      bpm: setup("bpm"),
      bars: setup("bars"),
      click: value("click"),
      layers,
    };
    // Free text, so a double edit keeps both versions like the journal's other notes. Absent when empty.
    const notes = pickText(b?.notes, hasBase, { value: l.notes ?? "", updatedAt: localUpdated }, { value: r.notes ?? "", updatedAt: remoteUpdated });
    if (notes) out.notes = notes;
    else delete out.notes;
    const loop = setup("loopSeconds");
    if (loop === undefined) delete out.loopSeconds;
    else out.loopSeconds = loop;
    return [out];
  });
}

const TEXT_FIELDS = ["inspiration", "idea", "wants"] as const;

function mergeJournal(base: Journal | undefined, l: Journal, r: Journal, newId: () => string): Journal {
  const hasBase = !!base;
  const laterIsLocal = l.updatedAt > r.updatedAt; // a tie goes to remote
  const ls = <T>(f: (j: Journal) => T): Side<T> => ({ value: f(l), updatedAt: l.updatedAt });
  const rs = <T>(f: (j: Journal) => T): Side<T> => ({ value: f(r), updatedAt: r.updatedAt });
  const value = <T>(f: (j: Journal) => T) => pickValue(base && f(base), hasBase, ls(f), rs(f));
  const text = (f: (j: Journal) => string) => pickText(base && f(base), hasBase, ls(f), rs(f));
  const items = <K extends "taste" | "assets" | "auditNotes">(k: K, title: string) =>
    mergeItems<Titled>(base?.[k] ?? [], l[k], r[k], laterIsLocal, title as never, newId) as Journal[K];

  const out: Journal = {
    ...(laterIsLocal ? l : r),
    name: value((j) => j.name),
    type: value((j) => j.type),
    lastStage: value((j) => j.lastStage),
    draft: value((j) => j.draft),
    final: value((j) => j.final),
    updatedAt: Math.max(l.updatedAt, r.updatedAt),
    brief: Object.fromEntries(TEXT_FIELDS.map((k) => [k, text((j) => j.brief[k])])) as Journal["brief"],
    tighten: text((j) => j.tighten),
    reflection: text((j) => j.reflection),
    taste: items("taste", "title"),
    assets: items("assets", "name"),
    auditNotes: items("auditNotes", "text"),
  };
  // Optional fields: only write them when there's a value, so identical sides give an identical doc.
  const optional = { groupId: value((j) => j.groupId), order: value((j) => j.order) };
  for (const [k, v] of Object.entries(optional)) {
    if (v === undefined) delete (out as Record<string, unknown>)[k];
    else (out as Record<string, unknown>)[k] = v;
  }
  if (l.releaseItems === undefined && r.releaseItems === undefined) delete out.releaseItems;
  else {
    out.releaseItems = mergeItems(base?.releaseItems ?? [], l.releaseItems ?? [], r.releaseItems ?? [], laterIsLocal, "title", newId);
  }
  if (l.sketches === undefined && r.sketches === undefined) delete out.sketches;
  else out.sketches = mergeSketches(base?.sketches ?? [], l.sketches ?? [], r.sketches ?? [], l.updatedAt, r.updatedAt);
  return out;
}

function mergeGroup(base: Group | undefined, l: Group, r: Group): Group {
  const hasBase = !!base;
  const value = <K extends "name" | "description" | "order">(k: K) =>
    pickValue(base?.[k], hasBase, { value: l[k], updatedAt: l.updatedAt }, { value: r[k], updatedAt: r.updatedAt });
  return { ...(l.updatedAt > r.updatedAt ? l : r), name: value("name"), description: value("description"), order: value("order"), updatedAt: Math.max(l.updatedAt, r.updatedAt) };
}

export function mergeLibrary(base: LibraryDoc | null, local: LibraryDoc, remote: LibraryDoc, opts: MergeOptions = {}): LibraryDoc {
  const newId = opts.newId ?? (() => crypto.randomUUID());
  const b = base ?? emptyLibrary();
  const out = emptyLibrary();

  const groups = mergeKeyed(Object.values(b.groups), Object.values(local.groups), Object.values(remote.groups), (l, r) =>
    [mergeGroup(b.groups[l.id], l, r)],
  );
  for (const g of groups) out.groups[g.id] = g;

  const journals = mergeKeyed(Object.values(b.journals), Object.values(local.journals), Object.values(remote.journals), (l, r) =>
    [mergeJournal(b.journals[l.id], l, r, newId)],
  );
  for (const j of journals) {
    // A group deleted on one side must not leave journals pointing at nothing.
    out.journals[j.id] = j.groupId && !out.groups[j.groupId] ? { ...j, groupId: null } : j;
  }
  return out;
}

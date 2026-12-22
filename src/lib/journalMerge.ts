// Merge one journal three ways, for an open editor whose stored copy changed while the person was typing.
// Reuses the library merge on one-journal documents so the rules stay in one place.

import type { Journal } from "./journal.ts";
import { resolve, toLibrary } from "./library.ts";
import { mergeLibrary } from "./libraryMerge.ts";

// JSON.stringify depends on key order, so sort keys before comparing.
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
export const sameJournal = (a: Journal, b: Journal) => canon(a) === canon(b);

/** `loaded` is the copy the editor started from, `local` what's on screen, `stored` what's saved now. */
export function mergeJournalCopies(loaded: Journal, local: Journal, stored: Journal): Journal {
  const one = (j: Journal) => toLibrary([j], []);
  const merged = mergeLibrary(one(loaded), one(local), one(stored)).journals[local.id];
  // The merge marks every file as elsewhere; put back what this device holds. The screen's copy too:
  // the stored one doesn't know yet about a file this tab has only just saved.
  return resolve(resolve(merged, stored), local);
}

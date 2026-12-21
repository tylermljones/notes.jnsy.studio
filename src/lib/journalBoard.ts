import type { Group } from "./journalGroups.ts";
import type { JournalSummary } from "./journalDb.ts";

/** The key for the list of journals that are in no group. */
export const UNGROUPED = "ungrouped";

/** What the start screen shows: group ids in order, and the journal ids in each list (keyed by group id, or `UNGROUPED`). */
export type Layout = { groups: string[]; lists: Record<string, string[]> };

/** Sort groups and journals into the layout. A journal pointing at a group that no longer exists counts as Ungrouped. */
export function buildLayout(groups: Group[], journals: JournalSummary[]): Layout {
  const ordered = [...groups].sort((a, b) => a.order - b.order || b.createdAt - a.createdAt);
  const known = new Set(ordered.map((g) => g.id));
  const lists: Record<string, string[]> = { [UNGROUPED]: [] };
  for (const g of ordered) lists[g.id] = [];
  // `journals` arrives hand-picked first; keep that order inside each list.
  const sorted = [...journals].sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || 0);
  for (const j of sorted) lists[j.groupId && known.has(j.groupId) ? j.groupId : UNGROUPED].push(j.id);
  return { groups: ordered.map((g) => g.id), lists };
}

export const containerOf = (layout: Layout, journalId: string): string | null =>
  Object.keys(layout.lists).find((k) => layout.lists[k].includes(journalId)) ?? null;

/** Move a journal into another list, just before `beforeId` (or at the end when that is null). */
export function moveJournal(layout: Layout, id: string, to: string, beforeId: string | null): Layout {
  const lists: Record<string, string[]> = {};
  for (const k of Object.keys(layout.lists)) lists[k] = layout.lists[k].filter((x) => x !== id);
  const at = beforeId ? lists[to].indexOf(beforeId) : -1;
  lists[to].splice(at < 0 ? lists[to].length : at, 0, id);
  return { groups: layout.groups, lists };
}

export function moveWithin<T>(items: T[], from: number, to: number): T[] {
  const next = [...items];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

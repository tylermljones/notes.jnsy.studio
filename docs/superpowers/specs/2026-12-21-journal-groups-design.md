# Journal groups: design

## Intent
Let journals on the start screen be grouped by project, for example a "Stillness" group holding its music, visual and software journals.

Why: the list was one flat, newest-first list. As projects pile up it gets long, and the journals behind one bigger piece of work don't read as a set.

## Goals
- Groups have a name and a description, both editable.
- A journal is in one group at most, or in none ("Ungrouped").
- Drag and drop with `@dnd-kit/core` and `@dnd-kit/sortable`: move a journal between groups and Ungrouped, reorder groups, reorder journals inside a list. Works with mouse, touch and keyboard.
- Hand-picked order replaces newest-first. Anything new (group, journal, import) goes to the top of its list.
- A "Group" dropdown on each journal row as the non-drag way to move it, and a + on each group that makes a new journal straight into it.
- Deleting a group never deletes its journals. They move to the top of Ungrouped.

## Non-goals
- A journal in several groups.
- Exporting or importing a whole group.
- Syncing groups between devices. Like journals, groups are browser-only.
- Collapsing groups, colours, icons, nested groups.
- Any change inside a journal's own pages.

## Anti-goals
- Moving or reordering must never change a journal's `updatedAt`, or "last worked on" would lie.
- A refresh must never show a half-finished move.

## The start screen
- "New group" sits next to "New journal" and opens a small form (name, description), styled like the New journal form.
- Each group: a drag handle, its name as a heading, its description underneath (muted), Edit and Delete, then its journals in the existing row style with Export, Markdown, Delete and the Group dropdown.
- An empty group shows a quiet drop area: "Drag a journal here".
- "Ungrouped" sits below all groups. It shows whenever there is at least one group, even when empty. With no groups the screen looks as it did before (a flat list, still drag-orderable).
- Drag handles only, not whole rows, so touch scrolling and clicking a row to open it still work.
- Delete confirm: "Delete the group “Stillness”? Its journals will move to Ungrouped."

## Data
- New `groups` store (`DB_VERSION` 4): `{ id, name, description, order, createdAt, updatedAt }`. The upgrade only adds the store, so existing data is untouched.
- `Journal` gains optional `groupId?: string | null` and `order?: number`. `JournalSummary` gains `groupId` and `order`.
- Order is one number per item inside its list (group, or Ungrouped), lowest first.
  - New things get one less than the lowest, so they land on top with no rewriting.
  - A drop rewrites the order numbers of the whole arrangement (groups, and every list) in one transaction, changing only what differs (`saveLayout`).
- Journals made before this have no order. The first time the start screen loads, they are placed after anything already placed, newest first, so today's order is kept. Their `updatedAt` is not touched.
- A journal pointing at a group that no longer exists shows as Ungrouped.
- Deleting a group moves its journals to the top of Ungrouped in the order they had, in the same transaction as the delete.
- Importing a `.journal` or Markdown file: any `groupId` and `order` in the file are dropped and the journal goes to the top of Ungrouped (`saveNewJournal`). Exporting leaves them out too, since they are local. File validation only checks the core fields, so old and new files both read fine.

## Approaches
- One `order` number per item, rewritten on drop (chosen). Simple, and a rewrite at this size is cheap.
- Linked list (each item points at the one before). No rewrite, but a half-finished write breaks the chain and it is harder to query.
- Fractional ordering keys. Fewer writes, but needs a rebalance step for no real gain here.

For drag and drop, dnd-kit was chosen by Tyler. One drag area holds everything: groups are sortable, each list of journals is sortable and also a drop area, so journals can cross between lists. A journal moves into the other list while it is dragged, so rows slide out of the way.

## Constraints
- Plain NZ English, no em dashes in any copy.
- Group logic is in `journalGroups.ts` and pure list logic in `journalBoard.ts`, so unit tests run in plain Node like the rest.

## How we'll know it works
- Unit tests (`tests/journalGroups.test.ts`): upgrade from version 3 keeps journals; create, edit, delete a group; deleting moves journals to Ungrouped; move between groups; reorder; new things on top; import drops `groupId`.
- Playwright (`tests/e2e/groups.spec.ts`): create a group, drag a journal in and back out, reorder groups and journals, use the dropdown, edit and delete a group, keyboard dragging, order survives a reload.
- Not covered by an automated test: touch dragging on a real phone or tablet. It uses the same pointer sensor with `touch-action: none` on the handle.

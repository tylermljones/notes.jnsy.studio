"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Engine } from "@/lib/engine";
import { downloadBlob } from "@/lib/download";
import { exportJournal, exportJournalMarkdown, importJournal, importJournalMarkdown } from "@/lib/journalBackup";
import { JournalFileError } from "@/lib/journalFile";
import type { MarkdownProblem } from "@/lib/journalMarkdown";
import { onRemoteApplied } from "@/lib/libraryEvents";
import { JOURNAL_TYPES, newJournal, STAGES, type JournalType } from "@/lib/journal";
import { deleteJournal, saveNewJournal, type JournalSummary } from "@/lib/journalDb";
import { buildLayout, containerOf, moveJournal, moveWithin, UNGROUPED, type Layout } from "@/lib/journalBoard";
import { createGroup, deleteGroup, loadBoard, moveJournalToGroup, saveLayout, updateGroup, type Group } from "@/lib/journalGroups";
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
} from "@dnd-kit/core";
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

const typeLabel = (t: JournalType) => JOURNAL_TYPES.find((x) => x.id === t)?.label ?? t;

/** The journals on the start screen, plus the "New journal" form. */
export function JournalList({ onOpen, getEngine }: { onOpen: (id: string) => void; getEngine: () => Engine }) {
  const [journals, setJournals] = useState<JournalSummary[] | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [layout, setLayout] = useState<Layout | null>(null);
  const [dragging, setDragging] = useState<{ kind: "journal" | "group"; id: string } | null>(null);
  const beforeDrag = useRef<Layout | null>(null);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupName, setGroupName] = useState("");
  const [groupNote, setGroupNote] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  /** The group a new journal will go into, from the + on a group. Null means Ungrouped. */
  const [createIn, setCreateIn] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [type, setType] = useState<JournalType>("music");
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState<number | null>(null);
  const [notice, setNotice] = useState<MarkdownProblem[] | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const board = await loadBoard();
    setGroups(board.groups);
    setJournals(board.journals);
    setLayout(buildLayout(board.groups, board.journals));
  }, []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => onRemoteApplied(() => void refresh()), [refresh]);

  const create = async () => {
    try {
      const j = newJournal(name.trim() || "Untitled", type);
      await saveNewJournal(j, createIn);
      onOpen(j.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't make the journal.");
    }
  };

  const importFile = async (file: File) => {
    setError(null);
    setNotice(null);
    setImporting(0);
    try {
      if (/\.(md|markdown)$/i.test(file.name)) {
        const { problems } = await importJournalMarkdown(file);
        if (problems.length) setNotice(problems);
      } else await importJournal(file, getEngine(), setImporting);
      await refresh();
    } catch (e) {
      setError(e instanceof JournalFileError ? e.message : "Couldn't import that file.");
    } finally {
      setImporting(null);
    }
  };

  const download = async (j: JournalSummary) => {
    const { blob, fileName } = await exportJournal(j.id);
    downloadBlob(blob, fileName);
  };

  const downloadMarkdown = async (j: JournalSummary) => {
    const { blob, fileName } = await exportJournalMarkdown(j.id);
    downloadBlob(blob, fileName);
  };

  const remove = async (j: JournalSummary) => {
    if (!window.confirm(`Delete “${j.name}” and everything in it? This can't be undone.`)) return;
    await deleteJournal(j.id);
    void refresh();
  };

  const makeGroup = async () => {
    await createGroup(groupName, groupNote);
    setGroupName("");
    setGroupNote("");
    setCreatingGroup(false);
    await refresh();
  };

  const removeGroup = async (g: Group) => {
    if (!window.confirm(`Delete the group “${g.name}”? Its journals will move to Ungrouped.`)) return;
    await deleteGroup(g.id);
    await refresh();
  };

  const moveTo = async (j: JournalSummary, groupId: string | null) => {
    await moveJournalToGroup(j.id, groupId);
    await refresh();
  };

  // Up and down step to the next thing the dragged item can drop on: other groups for a group, other journals
  // and empty drop areas for a journal. The dragged item is centred on it, so the same collision rule picks it.
  const keyboardSteps: KeyboardCoordinateGetter = (event, { context: { active, droppableContainers, droppableRects, collisionRect }, currentCoordinates }) => {
    const down = event.code === "ArrowDown";
    if (!active || !collisionRect || (!down && event.code !== "ArrowUp")) return undefined;
    event.preventDefault();
    const kind = active.data.current?.kind;
    const here = collisionRect.top + collisionRect.height / 2;
    let best: { centre: number; left: number; width: number } | null = null;
    for (const c of droppableContainers.getEnabled()) {
      const k = c.data.current?.kind;
      const fits = kind === "group" ? k === "group" : k === "journal" || (k === "zone" && c.data.current?.empty);
      const rect = droppableRects.get(c.id);
      if (!fits || !rect || c.id === active.id) continue;
      const centre = rect.top + rect.height / 2;
      if (down ? centre <= here + 1 : centre >= here - 1) continue;
      if (!best || (down ? centre < best.centre : centre > best.centre)) best = { centre, left: rect.left, width: rect.width };
    }
    if (!best) return undefined;
    return { x: best.left + (best.width - collisionRect.width) / 2, y: best.centre - collisionRect.height / 2 };
  };

  // Mouse, touch (through the drag handle, which has touch-action: none) and keyboard.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: keyboardSteps }),
  );

  // Groups only meet groups, journals only meet journals and the drop areas inside groups.
  const collision: CollisionDetection = (args) => {
    const kind = args.active.data.current?.kind;
    const containers = args.droppableContainers.filter((c) => (kind === "group" ? c.data.current?.kind === "group" : c.data.current?.kind !== "group"));
    const scoped = { ...args, droppableContainers: containers };
    const hits = pointerWithin(scoped);
    if (hits.length) return [hits.find((h) => containers.find((c) => c.id === h.id)?.data.current?.kind === "journal") ?? hits[0]];
    return closestCenter(scoped);
  };

  const onDragStart = (e: DragStartEvent) => {
    beforeDrag.current = layout;
    setError(null);
    setDragging({ kind: e.active.data.current?.kind, id: String(e.active.id).replace(/^g:/, "") });
  };

  // A journal crossing into another list moves there as it is dragged, so the rows slide out of the way.
  const onDragOver = (e: DragOverEvent) => {
    if (!layout || e.active.data.current?.kind !== "journal" || !e.over) return;
    const id = String(e.active.id);
    const overKind = e.over.data.current?.kind;
    const to = overKind === "journal" ? containerOf(layout, String(e.over.id)) : overKind === "zone" ? (e.over.data.current?.container as string) : null;
    if (!to || to === containerOf(layout, id)) return;
    setLayout(moveJournal(layout, id, to, overKind === "journal" ? String(e.over.id) : null));
  };

  const onDragEnd = async (e: DragEndEvent) => {
    setDragging(null);
    if (!layout) return;
    // Let go over nothing: treat it as a cancel, so a journal that slid into another list goes back.
    if (!e.over) return onDragCancel();
    let next = layout;
    if (e.active.data.current?.kind === "group" && e.over) {
      const from = layout.groups.indexOf(String(e.active.id).replace(/^g:/, ""));
      const to = layout.groups.indexOf(String(e.over.id).replace(/^g:/, ""));
      if (from >= 0 && to >= 0 && from !== to) next = { ...layout, groups: moveWithin(layout.groups, from, to) };
    } else if (e.over && e.over.data.current?.kind === "journal") {
      const id = String(e.active.id);
      const list = containerOf(layout, id);
      if (list && list === containerOf(layout, String(e.over.id))) {
        const from = layout.lists[list].indexOf(id);
        const to = layout.lists[list].indexOf(String(e.over.id));
        if (from !== to) next = { ...layout, lists: { ...layout.lists, [list]: moveWithin(layout.lists[list], from, to) } };
      }
    }
    setLayout(next);
    try {
      await saveLayout(next);
      setError(null);
    } catch {
      setError("Couldn't save that move. Your browser may be blocking storage.");
    } finally {
      await refresh();
    }
  };

  const onDragCancel = () => {
    setDragging(null);
    if (beforeDrag.current) setLayout(beforeDrag.current);
  };

  const byId = new Map((journals ?? []).map((j) => [j.id, j]));
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const hasGroups = groups.length > 0;

  const row = (j: JournalSummary) => (
    <JournalRow
      key={j.id}
      j={j}
      groups={groups}
      onOpen={() => onOpen(j.id)}
      onExport={() => void download(j)}
      onMarkdown={() => void downloadMarkdown(j)}
      onDelete={() => void remove(j)}
      onGroup={(gid) => void moveTo(j, gid)}
    />
  );

  const announcements = {
    onDragStart: ({ active }: { active: { id: string | number } }) => `Picked up ${labelFor(String(active.id))}.`,
    onDragOver: ({ active, over }: { active: { id: string | number }; over: { id: string | number } | null }) =>
      over ? `${labelFor(String(active.id))} is over ${labelFor(String(over.id))}.` : undefined,
    onDragEnd: ({ active }: { active: { id: string | number } }) => `Dropped ${labelFor(String(active.id))}.`,
    onDragCancel: ({ active }: { active: { id: string | number } }) => `Moving ${labelFor(String(active.id))} was cancelled.`,
  };
  function labelFor(id: string) {
    if (id.startsWith("g:")) return `the group ${groupById.get(id.slice(2))?.name ?? ""}`;
    if (id.startsWith("c:")) return id === `c:${UNGROUPED}` ? "Ungrouped" : `the group ${groupById.get(id.slice(2))?.name ?? ""}`;
    return byId.get(id)?.name ?? "a journal";
  }

  return (
    <section className="journals" aria-label="Journals">
      <div className="journals-head">
        <h2>Journals</h2>
        <span className="row">
          <button type="button" className="link" disabled={importing !== null} onClick={() => importRef.current?.click()}>
            {importing !== null ? "Importing…" : "Import"}
          </button>
          {!creating && (
            <button
              type="button"
              className="btn primary"
              onClick={() => {
                setCreateIn(null);
                setCreating(true);
              }}
            >
              New journal
            </button>
          )}
          {!creatingGroup && (
            <button type="button" className="btn" onClick={() => setCreatingGroup(true)}>
              New group
            </button>
          )}
        </span>
      </div>

      <input
        ref={importRef}
        type="file"
        accept=".journal,.md,.markdown"
        hidden
        aria-label="Import a .journal or Markdown file"
        data-testid="journal-import-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void importFile(f);
        }}
      />
      {error && !creating && <p className="error" role="alert">{error}</p>}
      {notice && (
        <div className="muted" role="status" data-testid="markdown-notice">
          <p>Imported as a new journal. {notice.length === 1 ? "One line" : `${notice.length} lines`} couldn't be placed:</p>
          <ul>
            {notice.slice(0, 8).map((p, i) => (
              <li key={i}>
                Line {p.line}: {p.reason}
              </li>
            ))}
            {notice.length > 8 && <li>and {notice.length - 8} more</li>}
          </ul>
        </div>
      )}

      {creatingGroup && (
        <form
          className="new-journal"
          aria-label="New group"
          onSubmit={(e) => {
            e.preventDefault();
            void makeGroup();
          }}
        >
          <label className="field">
            <span className="field-label">Group name</span>
            <input autoFocus value={groupName} placeholder="What is it called?" onChange={(e) => setGroupName(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Description</span>
            <textarea rows={2} value={groupNote} placeholder="What is this project about?" onChange={(e) => setGroupNote(e.target.value)} />
          </label>
          <div className="row">
            <button type="submit" className="btn primary">Create group</button>
            <button type="button" className="link" onClick={() => setCreatingGroup(false)}>Cancel</button>
          </div>
        </form>
      )}

      {creating && (
        <form
          className="new-journal"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <label className="field">
            <span className="field-label">Journal name</span>
            <input autoFocus value={name} placeholder="What is it called?" onChange={(e) => setName(e.target.value)} />
          </label>
          {createIn && groupById.get(createIn) && <p className="muted">It will go in the group “{groupById.get(createIn)!.name}”.</p>}
          <fieldset className="type-picker">
            <legend>What are we working on today?</legend>
            <div className="type-cards">
              {JOURNAL_TYPES.map((t) => (
                <label key={t.id} className={`type-card${type === t.id ? " on" : ""}`}>
                  <input type="radio" name="new-type" checked={type === t.id} onChange={() => setType(t.id)} />
                  <span className="type-name">{t.label}</span>
                  <span className="muted">{t.blurb}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="row">
            <button type="submit" className="btn primary">Create journal</button>
            <button type="button" className="link" onClick={() => setCreating(false)}>Cancel</button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </form>
      )}

      {journals && journals.length === 0 && !hasGroups && !creating && <p className="muted">No journals yet. Start one to take an idea from brief to release.</p>}
      {layout && (journals!.length > 0 || hasGroups) && (
        <DndContext
          id="journal-groups"
          sensors={sensors}
          collisionDetection={collision}
          accessibility={{ announcements }}
          onDragStart={onDragStart}
          onDragOver={onDragOver}
          onDragEnd={(e) => void onDragEnd(e)}
          onDragCancel={onDragCancel}
        >
          <SortableContext items={layout.groups.map((id) => `g:${id}`)} strategy={verticalListSortingStrategy}>
            {layout.groups.map((gid) => {
              const g = groupById.get(gid);
              return g && (
                <GroupSection
                  key={gid}
                  group={g}
                  editing={editing === gid}
                  onEdit={() => setEditing(gid)}
                  onSave={async (name, description) => {
                    await updateGroup(gid, { name, description });
                    setEditing(null);
                    await refresh();
                  }}
                  onCancel={() => setEditing(null)}
                  onDelete={() => void removeGroup(g)}
                  onAdd={() => {
                    setCreateIn(gid);
                    setCreating(true);
                  }}
                >
                  <Zone container={gid} ids={layout.lists[gid]}>
                    {layout.lists[gid].map((id) => byId.get(id) && row(byId.get(id)!))}
                  </Zone>
                </GroupSection>
              );
            })}
          </SortableContext>
          {hasGroups ? (
            <section className="group ungrouped" aria-label="Ungrouped">
              <h3>Ungrouped</h3>
              <Zone container={UNGROUPED} ids={layout.lists[UNGROUPED]}>
                {layout.lists[UNGROUPED].map((id) => byId.get(id) && row(byId.get(id)!))}
              </Zone>
            </section>
          ) : (
            <Zone container={UNGROUPED} ids={layout.lists[UNGROUPED]}>
              {layout.lists[UNGROUPED].map((id) => byId.get(id) && row(byId.get(id)!))}
            </Zone>
          )}
          <DragOverlay dropAnimation={null}>
            {dragging?.kind === "journal" && byId.get(dragging.id) ? (
              <div className="drag-ghost recent-like">
                <span className="recent-name">{byId.get(dragging.id)!.name}</span>
              </div>
            ) : dragging?.kind === "group" && groupById.get(dragging.id) ? (
              <div className="drag-ghost recent-like">
                <span className="recent-name">{groupById.get(dragging.id)!.name}</span>
              </div>
            ) : null}
          </DragOverlay>
        </DndContext>
      )}
    </section>
  );
}

const Grip = () => (
  <svg width="10" height="16" viewBox="0 0 10 16" aria-hidden="true" fill="currentColor">
    {[2, 8, 14].map((y) => [2, 8].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.3" />))}
  </svg>
);

/** The drop area for one list of journals. An empty one says so, and can still be dropped on. */
function Zone({ container, ids, children }: { container: string; ids: string[]; children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: `c:${container}`, data: { kind: "zone", container, empty: ids.length === 0 } });
  return (
    <div ref={setNodeRef} className={`zone${isOver ? " over" : ""}`} data-testid={`zone-${container === UNGROUPED ? "ungrouped" : "group"}`}>
      <SortableContext items={ids} strategy={verticalListSortingStrategy}>
        {ids.length > 0 ? <ul className="journal-items">{children}</ul> : <p className="drop-empty muted">Drag a journal here</p>}
      </SortableContext>
    </div>
  );
}

function GroupSection({
  group,
  editing,
  onEdit,
  onSave,
  onCancel,
  onDelete,
  onAdd,
  children,
}: {
  group: Group;
  editing: boolean;
  onEdit: () => void;
  onSave: (name: string, description: string) => void | Promise<void>;
  onCancel: () => void;
  onDelete: () => void;
  onAdd: () => void;
  children: React.ReactNode;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: `g:${group.id}`, data: { kind: "group" } });
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description);
  // Opening Edit always starts from what is saved, not from text typed before a Cancel.
  useEffect(() => {
    if (editing) {
      setName(group.name);
      setDescription(group.description);
    }
  }, [editing, group.name, group.description]);
  return (
    <section
      ref={setNodeRef}
      className={`group${isDragging ? " dragging" : ""}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      aria-label={`Group ${group.name}`}
    >
      {editing ? (
        <form
          className="new-journal"
          onSubmit={(e) => {
            e.preventDefault();
            void onSave(name, description);
          }}
        >
          <label className="field">
            <span className="field-label">Group name</span>
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field">
            <span className="field-label">Description</span>
            <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <div className="row">
            <button type="submit" className="btn primary">Save</button>
            <button type="button" className="link" onClick={onCancel}>Cancel</button>
          </div>
        </form>
      ) : (
        <div className="group-head">
          <button type="button" ref={setActivatorNodeRef} className="drag-handle" aria-label={`Move the group ${group.name}`} {...attributes} {...listeners}>
            <Grip />
          </button>
          <div className="group-title">
            <h3>{group.name}</h3>
            {group.description && <p className="muted">{group.description}</p>}
          </div>
          <button type="button" className="link add-journal" onClick={onAdd} aria-label={`New journal in ${group.name}`} title="New journal in this group">
            +
          </button>
          <button type="button" className="link" onClick={onEdit} aria-label={`Edit the group ${group.name}`}>
            Edit
          </button>
          <button type="button" className="link danger" onClick={onDelete} aria-label={`Delete the group ${group.name}`}>
            Delete
          </button>
        </div>
      )}
      {children}
    </section>
  );
}

function JournalRow({
  j,
  groups,
  onOpen,
  onExport,
  onMarkdown,
  onDelete,
  onGroup,
}: {
  j: JournalSummary;
  groups: Group[];
  onOpen: () => void;
  onExport: () => void;
  onMarkdown: () => void;
  onDelete: () => void;
  onGroup: (groupId: string | null) => void;
}) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: j.id, data: { kind: "journal" } });
  return (
    <li ref={setNodeRef} className={isDragging ? "dragging" : undefined} style={{ transform: CSS.Translate.toString(transform), transition }}>
      <button type="button" ref={setActivatorNodeRef} className="drag-handle" aria-label={`Move ${j.name}`} {...attributes} {...listeners}>
        <Grip />
      </button>
      <button type="button" className="journal-open recent-like" onClick={onOpen}>
        <span className="recent-name">{j.name}</span>
        <span className="muted">
          {typeLabel(j.type)} · last worked on {STAGES.find((s) => s.id === j.lastStage)?.label.toLowerCase()} · {new Date(j.updatedAt).toLocaleDateString()}
        </span>
      </button>
      {groups.length > 0 && (
        <select className="group-pick" aria-label={`Group for ${j.name}`} value={j.groupId && groups.some((g) => g.id === j.groupId) ? j.groupId : ""} onChange={(e) => onGroup(e.target.value || null)}>
          <option value="">No group</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      )}
      <button type="button" className="link" onClick={onExport} aria-label={`Export ${j.name}`}>
        Export
      </button>
      <button type="button" className="link" onClick={onMarkdown} aria-label={`Download ${j.name} as Markdown`}>
        Markdown
      </button>
      <button type="button" className="link danger" onClick={onDelete} aria-label={`Delete ${j.name}`}>
        Delete
      </button>
    </li>
  );
}

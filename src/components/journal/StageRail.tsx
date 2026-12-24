"use client";

import { useEffect, useState } from "react";
import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { STAGES, type Journal, type StageId } from "@/lib/journal";
import { Grip } from "./Grip";

/** Does this section have anything in it yet? Shown as a dot in the rail. */
export function hasContent(j: Journal, id: StageId): boolean {
  switch (id) {
    case "brief": return Object.values(j.brief).some((t) => t.trim());
    case "taste": return j.taste.length > 0;
    case "assets": return j.assets.length > 0;
    case "draft": return j.draft !== null;
    case "audit": return j.auditNotes.length > 0 || j.draft?.sessionId !== undefined;
    case "tighten": return j.tighten.trim() !== "";
    case "release": return j.final !== null || (j.releaseItems?.length ?? 0) > 0 || j.reflection.trim() !== "";
  }
}

type Stage = { id: StageId; label: string; title: string };

function RailItem({ stage, filled, current, onJump }: { stage: Stage; filled: boolean; current: boolean; onJump: (id: StageId) => void }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: stage.id });
  return (
    <div ref={setNodeRef} className={`rail-item${isDragging ? " dragging" : ""}`} style={{ transform: CSS.Translate.toString(transform), transition }}>
      <button type="button" ref={setActivatorNodeRef} className="drag-handle" aria-label={`Move ${stage.label}`} {...attributes} {...listeners}>
        <Grip />
      </button>
      <a href={`#stage-${stage.id}`} onClick={() => onJump(stage.id)} className={current ? "current" : undefined} aria-current={current ? "true" : undefined}>
        <span className={`dot${filled ? " on" : ""}`} aria-hidden />
        {stage.title}
      </a>
    </div>
  );
}

/** A sticky list of jump links to the sections of the one page. The section in view is marked. */
export function StageRail({ journal, stages, onReorder, onJump }: { journal: Journal; stages: Stage[]; onReorder: (ids: StageId[]) => void; onJump: (id: StageId) => void }) {
  const [current, setCurrent] = useState<StageId>(stages[0].id);
  // Mouse, touch (through the handle, which has touch-action: none) and keyboard.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const ids = stages.map((s) => s.id);
    onReorder(arrayMove(ids, ids.indexOf(active.id as StageId), ids.indexOf(over.id as StageId)));
  };
  const name = (id: string | number) => stages.find((s) => s.id === id)?.label ?? "a section";
  const announcements = {
    onDragStart: ({ active }: { active: { id: string | number } }) => `Picked up ${name(active.id)}.`,
    onDragOver: ({ active, over }: { active: { id: string | number }; over: { id: string | number } | null }) =>
      over ? `${name(active.id)} is over ${name(over.id)}.` : undefined,
    onDragEnd: ({ active }: { active: { id: string | number } }) => `Dropped ${name(active.id)}.`,
    onDragCancel: ({ active }: { active: { id: string | number } }) => `Moving ${name(active.id)} was cancelled.`,
  };

  useEffect(() => {
    const els = STAGES.map((s) => document.getElementById(`stage-${s.id}`)).filter((e): e is HTMLElement => !!e);
    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) setCurrent(visible.target.id.replace("stage-", "") as StageId);
      },
      { rootMargin: "-10% 0px -70% 0px" },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <nav className="stage-rail" aria-label="Stages">
      <DndContext id="stage-rail" sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} accessibility={{ announcements }}>
        <SortableContext items={stages.map((st) => st.id)} strategy={rectSortingStrategy}>
          {stages.map((st) => (
            <RailItem key={st.id} stage={st} filled={hasContent(journal, st.id)} current={current === st.id} onJump={onJump} />
          ))}
        </SortableContext>
      </DndContext>
    </nav>
  );
}

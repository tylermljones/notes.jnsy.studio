"use client";

import { tightenCopy } from "@/lib/journal";
import { NotesField } from "./NotesField";
import type { StageProps } from "./stage";

export function TightenStage({ journal, update }: StageProps) {
  return (
    <div className="stage-body">
      <NotesField
        label={tightenCopy(journal.type).label}
        hint={tightenCopy(journal.type).hint}
        rows={5}
        value={journal.tighten}
        onChange={(v) => update((j) => ({ ...j, lastStage: "tighten", tighten: v }))}
      />
    </div>
  );
}

"use client";

import { NotesField } from "./NotesField";
import type { StageProps } from "./stage";

export function TightenStage({ journal, update }: StageProps) {
  return (
    <div className="stage-body">
      <NotesField
        label="Mixdown notes, redirection, changes"
        hint="What you will change after the audit: mixdown notes, design redirection, code changes."
        rows={5}
        value={journal.tighten}
        onChange={(v) => update((j) => ({ ...j, lastStage: "tighten", tighten: v }))}
      />
    </div>
  );
}

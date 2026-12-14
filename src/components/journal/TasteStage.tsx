"use client";

import { MediaBoard } from "./MediaBoard";
import type { StageProps } from "./stage";

/** The mood board: links and images that show the taste of the project. */
export function TasteStage({ journal, update }: StageProps) {
  return (
    <MediaBoard
      journalId={journal.id}
      items={journal.taste}
      onItems={(fn) => update((j) => ({ ...j, lastStage: "taste", taste: fn(j.taste) }))}
      slotPrefix="taste"
      intro="Collect what the finished thing should feel like. Paste a link, or drop, paste or pick images."
      allowVideo={false}
      testId="taste-file-input"
      refusal="Only images and links go on the mood board."
    />
  );
}

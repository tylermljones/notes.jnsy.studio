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
      intro="Collect what the finished thing should feel like. Paste a link (YouTube, Vimeo, Spotify, SoundCloud, Bandcamp and Figma links play right here), drag a link or picture in from another window, or drop, paste or pick images, audio and PDFs."
      allowVideo={false}
      testId="taste-file-input"
      refusal="Only images, audio, PDFs and links go on the mood board."
    />
  );
}

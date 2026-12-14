"use client";

import { JOURNAL_TYPES, type JournalType } from "@/lib/journal";
import { NotesField } from "./NotesField";
import type { StageProps } from "./stage";

export function BriefStage({ journal, update }: StageProps) {
  const setBrief = (key: keyof typeof journal.brief) => (v: string) =>
    update((j) => ({ ...j, lastStage: "brief", brief: { ...j.brief, [key]: v } }));
  return (
    <div className="stage-body">
      <fieldset className="type-picker">
        <legend>What are we working on today?</legend>
        <div className="type-cards">
          {JOURNAL_TYPES.map((t) => (
            <label key={t.id} className={`type-card${journal.type === t.id ? " on" : ""}`}>
              <input
                type="radio"
                name="journal-type"
                checked={journal.type === t.id}
                onChange={() => update((j) => ({ ...j, lastStage: "brief", type: t.id as JournalType }))}
              />
              <span className="type-name">{t.label}</span>
              <span className="muted">{t.blurb}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <NotesField label="The idea" hint="The overall idea, in your own words." value={journal.brief.idea} onChange={setBrief("idea")} />
      <NotesField label="Inspiration" hint="What sparked this? What have you seen, heard or felt?" value={journal.brief.inspiration} onChange={setBrief("inspiration")} />
      <NotesField label="What I want" hint="What it needs to be, and what it must not be." value={journal.brief.wants} onChange={setBrief("wants")} />
    </div>
  );
}

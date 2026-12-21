"use client";

import type { ReactNode } from "react";
import { STAGES, type StageId } from "@/lib/journal";
import type { Engine } from "@/lib/engine";
import { AssetsStage } from "./AssetsStage";
import { AuditStage } from "./AuditStage";
import { downloadBlob } from "@/lib/download";
import { exportJournal, exportJournalMarkdown } from "@/lib/journalBackup";
import { BriefStage } from "./BriefStage";
import { DraftStage } from "./DraftStage";
import { ReleaseStage } from "./ReleaseStage";
import { StageRail } from "./StageRail";
import { TasteStage } from "./TasteStage";
import { TightenStage } from "./TightenStage";
import { useAudioSession } from "./useAudioSession";
import { useJournal } from "./useJournal";

/** One journal as one long page: every stage is a section, in order, so the whole project is visible together. */
export function JournalView({ id, engine, onClose }: { id: string; engine: Engine; onClose: () => void }) {
  const { journal, update, saveError, missing, flush } = useJournal(id);
  const session = useAudioSession(journal, engine);

  if (missing) {
    return (
      <main className="journal">
        <p className="error">That journal couldn&apos;t be found. It may have been deleted.</p>
        <button type="button" className="link" onClick={onClose}>← Library</button>
      </main>
    );
  }
  if (!journal) return <main className="journal"><p className="muted">Opening…</p></main>;

  const sections: Record<StageId, ReactNode> = {
    brief: <BriefStage journal={journal} update={update} />,
    taste: <TasteStage journal={journal} update={update} />,
    assets: <AssetsStage journal={journal} update={update} engine={engine} />,
    draft: <DraftStage journal={journal} update={update} engine={engine} />,
    audit: <AuditStage journal={journal} update={update} engine={engine} session={session} />,
    tighten: <TightenStage journal={journal} update={update} />,
    release: <ReleaseStage journal={journal} update={update} engine={engine} session={session} />,
  };

  return (
    <main className="journal">
      <header className="journal-head">
        <button type="button" className="link" onClick={() => void flush().then(onClose)}>
          ← Library
        </button>
        <input
          className="title-input"
          value={journal.name}
          aria-label="Journal name"
          onChange={(e) => update((j) => ({ ...j, name: e.target.value }))}
        />
        <button
          type="button"
          className="link"
          onClick={async () => {
            await flush();
            const { blob, fileName } = await exportJournal(id);
            downloadBlob(blob, fileName);
          }}
        >
          Export journal
        </button>
        <button
          type="button"
          className="link"
          onClick={async () => {
            await flush();
            const { blob, fileName } = await exportJournalMarkdown(id);
            downloadBlob(blob, fileName);
          }}
        >
          Download as Markdown
        </button>
        {saveError && <span className="error" role="alert">{saveError}</span>}
      </header>
      <div className="journal-body">
        <StageRail journal={journal} />
        <div className="stages">
          {STAGES.map((s) => (
            <section key={s.id} id={`stage-${s.id}`} className="stage" aria-labelledby={`stage-title-${s.id}`}>
              <h2 id={`stage-title-${s.id}`} className="stage-title">
                {s.step > 0 ? `${s.step} ` : ""}
                {s.label}
              </h2>
              {sections[s.id]}
            </section>
          ))}
        </div>
      </div>
    </main>
  );
}

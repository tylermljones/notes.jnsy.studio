"use client";

import { useEffect, useState, type ReactNode } from "react";
import { STAGES, stageTitles, type StageId } from "@/lib/journal";
import type { Engine } from "@/lib/engine";
import { SiteBar } from "@/components/SiteBar";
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
import { useSectionOrder } from "./useSectionOrder";

/** One journal as one long page: every stage is a section, in order, so the whole project is visible together. */
export function JournalView({ id, engine, onClose }: { id: string; engine: Engine; onClose: () => void }) {
  const { journal, update, saveError, missing, flush } = useJournal(id);
  const session = useAudioSession(journal, engine);
  // Everything starts folded, so we remember what was opened. The key name is new so old "folded" lists can't flip meaning.
  const [opened, setOpened] = useState<Set<StageId>>(new Set());
  // View state, so it stays on this device and out of the journal (and sync).
  const openKey = `open-stages:${id}`;
  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(openKey) ?? "[]");
      if (Array.isArray(saved)) setOpened(new Set(saved.filter((s): s is StageId => STAGES.some((st) => st.id === s))));
    } catch {
      // Unreadable or blocked storage just means everything starts folded.
    }
  }, [openKey]);
  const setStageOpen = (sid: StageId, open: boolean) => {
    const next = new Set(opened);
    if (open) next.add(sid);
    else next.delete(sid);
    setOpened(next);
    try {
      localStorage.setItem(openKey, JSON.stringify([...next]));
    } catch {
      // Not saving is fine; the change still works for this visit.
    }
  };
  const [order, setOrder] = useSectionOrder();
  const stages = stageTitles(order);
  const folded = { has: (sid: StageId) => !opened.has(sid) };

  if (missing) {
    return (
      <>
        <SiteBar />
        <main className="journal">
          <p className="error">That journal couldn&apos;t be found. It may have been deleted.</p>
          <button type="button" className="link" onClick={onClose}>← Library</button>
        </main>
      </>
    );
  }
  if (!journal) return <><SiteBar /><main className="journal"><p className="muted">Opening…</p></main></>;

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
    <>
    <SiteBar />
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
        <StageRail journal={journal} stages={stages} onReorder={setOrder} onJump={(sid) => setStageOpen(sid, true)} />
        <div className="stages">
          {stages.map((s) => (
            <section key={s.id} id={`stage-${s.id}`} className={`stage${folded.has(s.id) ? " folded" : ""}`} aria-labelledby={`stage-title-${s.id}`}>
              <span className="timecode" aria-hidden="true">{s.label.toLowerCase()}</span>
              <h2 id={`stage-title-${s.id}`} className="stage-title">
                <button
                  type="button"
                  className="fold-toggle"
                  aria-expanded={!folded.has(s.id)}
                  aria-controls={`stage-content-${s.id}`}
                  onClick={() => setStageOpen(s.id, folded.has(s.id))}
                >
                  {s.title}
                </button>
              </h2>
              {/* Hidden, not unmounted, so audio and unsaved typing survive a fold. */}
              <div id={`stage-content-${s.id}`} hidden={folded.has(s.id)} className="stage-content">
                {sections[s.id]}
              </div>
            </section>
          ))}
        </div>
      </div>
    </main>
    </>
  );
}

"use client";

import { useRef, useState } from "react";
import { CancelledError } from "@/lib/analyzeFile";
import { addDraft, removeDraft, removeReplacedDraft } from "@/lib/draft";
import { toolsFor } from "@/lib/journal";
import { formatBytes } from "@/lib/format";
import { AUDIO_FORMATS_LABEL } from "@/lib/stems";
import { OtherDevicePicture, pictureElsewhere } from "./OtherDevicePicture";
import type { AudioStageProps } from "./stage";

/** One upload slot for the first iteration. */
export function DraftStage({ journal, update, engine }: AudioStageProps) {
  const tools = toolsFor(journal.type);
  const fileRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [replacing, setReplacing] = useState(false);

  const take = async (file: File) => {
    setMessage(null);
    const abort = new AbortController();
    abortRef.current = abort;
    setBusy(0);
    const previous = journal;
    try {
      const { draft } = await addDraft(journal, file, engine, (p) => setBusy(p.overall), abort.signal);
      // The old draft goes only once the new one is safely in, so a cancel or a failure keeps it.
      await removeReplacedDraft(previous, draft);
      // A new draft starts a fresh audit: the old draft's notes no longer line up with it.
      // With no old draft, any notes already written aren't about one, so they stay.
      update((j) => ({ ...j, lastStage: "draft", draft, auditNotes: j.draft ? [] : j.auditNotes }));
    } catch (e) {
      if (!(e instanceof CancelledError)) setMessage(e instanceof Error && e.message ? e.message : "Couldn't read that file.");
    } finally {
      abortRef.current = null;
      setBusy(null);
      setReplacing(false);
    }
  };

  const remove = async () => {
    await removeDraft(journal);
    update((j) => ({ ...j, draft: null, auditNotes: [] }));
  };

  const d = journal.draft;
  const showSlot = !d || replacing;
  const picture = pictureElsewhere(journal, "draft");
  const elsewhere = " · File is on your other device";

  return (
    <div className="stage-body">
      {d && (
        <div className="file-card">
          <div>
            <span className="file-name">{d.name}</span>
            <span className="muted">
              {formatBytes(d.size)} · added {new Date(d.addedAt).toLocaleDateString()}
              {d.fileElsewhere &&
                (picture ? <OtherDevicePicture journalId={journal.id} slot="draft" version={picture.version} alt={`Draft: ${d.name}`} fallback={elsewhere} /> : elsewhere)}
            </span>
          </div>
          <div className="row">
            <button
              type="button"
              className="link"
              onClick={() => {
                if (window.confirm("Replacing the draft also removes the audit notes on the old one. Carry on?")) {
                  setReplacing(true);
                  fileRef.current?.click();
                }
              }}
            >
              Replace
            </button>
            <button
              type="button"
              className="link danger"
              onClick={() => {
                if (window.confirm("Remove the draft and its audit notes?")) void remove();
              }}
            >
              Remove
            </button>
          </div>
        </div>
      )}

      {busy !== null ? (
        <div className="drop-note">
          <span className="muted">Reading the audio… {Math.round(busy * 100)}%</span>
          <button type="button" className="link" onClick={() => abortRef.current?.abort()}>Cancel</button>
        </div>
      ) : (
        showSlot && (
          <button type="button" className="drop small" onClick={() => fileRef.current?.click()}>
            <span className="drop-title">{tools.draftLabel}</span>
            <span className="muted">{tools.waveformAudit ? AUDIO_FORMATS_LABEL : "Any file. One draft at a time."}</span>
          </button>
        )
      )}
      <input
        ref={fileRef}
        type="file"
        hidden
        accept={tools.draftAccept || undefined}
        data-testid="draft-file-input"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          void take(f);
        }}
      />
      {message && <p className="error" role="alert">{message}</p>}
    </div>
  );
}

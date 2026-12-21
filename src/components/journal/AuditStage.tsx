"use client";

import { Editor } from "@/components/Editor";
import { toolsFor } from "@/lib/journal";
import type { Engine } from "@/lib/engine";
import type { AudioSession } from "./useAudioSession";
import type { StageProps } from "./stage";

/** Listening notes pinned to the draft for music, a plain list of notes for everything else. */
export function AuditStage({ journal, update, engine, session }: StageProps & { engine: Engine; session: AudioSession }) {
  if (toolsFor(journal.type).waveformAudit) {
    if (!journal.draft) return <p className="muted">Add a draft in step 3 to listen and pin notes to it.</p>;
    if (journal.draft.fileElsewhere) return <p className="muted">File is on your other device, so there is nothing to listen to here yet.</p>;
    if (!journal.draft.sessionId)
      return <p className="muted">This draft isn&apos;t audio, so there is nothing to listen to. Replace it in step 3 with an audio file.</p>;
    if (session.status === "missing")
      return <p className="error">The browser cleared this draft&apos;s audio. Upload it again in step 3.</p>;
    if (session.status !== "ready") return <p className="muted">Opening the draft…</p>;
    return <Editor key={session.project.id} embedded project={session.project} engine={engine} warnings={[]} />;
  }

  const set = (id: string, patch: Partial<(typeof journal.auditNotes)[number]>) =>
    update((j) => ({ ...j, lastStage: "audit", auditNotes: j.auditNotes.map((n) => (n.id === id ? { ...n, ...patch } : n)) }));
  return (
    <div className="stage-body">
      <p className="muted">Be critical. Write down what isn&apos;t working. Notes here feed Tighten up.</p>
      {journal.auditNotes.length > 0 && (
        <ol className="audit-notes">
          {journal.auditNotes.map((n, i) => (
            <li key={n.id} className={n.resolved ? "resolved" : undefined}>
              <span className="note-index">{i + 1}</span>
              <textarea aria-label={`Audit note ${i + 1}`} rows={2} value={n.text} onChange={(e) => set(n.id, { text: e.target.value })} />
              <label className="note-check">
                <input type="checkbox" checked={n.resolved} onChange={(e) => set(n.id, { resolved: e.target.checked })} />
                Done
              </label>
              <button
                type="button"
                className="link danger"
                aria-label={`Delete audit note ${i + 1}`}
                onClick={() => update((j) => ({ ...j, auditNotes: j.auditNotes.filter((x) => x.id !== n.id) }))}
              >
                Delete
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="row">
        <button
          type="button"
          className="btn"
          onClick={() =>
            update((j) => ({
              ...j,
              lastStage: "audit",
              auditNotes: [...j.auditNotes, { id: crypto.randomUUID(), text: "", resolved: false, createdAt: Date.now() }],
            }))
          }
        >
          Add audit note
        </button>
      </div>
    </div>
  );
}

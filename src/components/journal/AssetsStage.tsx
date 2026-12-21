"use client";

import { useState } from "react";
import { newSketch, type Asset, type JournalType } from "@/lib/journal";
import { deleteFile, putFile } from "@/lib/journalDb";
import type { AudioStageProps } from "./stage";
import { VoiceSketch } from "./VoiceSketch";

const KIND_HINTS: Record<JournalType, string> = {
  music: "drums, bass, vocal, synth, sample",
  software: "component, API, data, copy",
  visual: "photo, illustration, type, texture",
  other: "whatever fits",
};

/** What the project is made from, and why each piece earns its place. */
export function AssetsStage({ journal, update, engine }: AudioStageProps) {
  const [message, setMessage] = useState<string | null>(null);

  const edit = (id: string, patch: Partial<Asset>) =>
    update((j) => ({ ...j, lastStage: "assets", assets: j.assets.map((a) => (a.id === id ? { ...a, ...patch } : a)) }));

  const add = () =>
    update((j) => ({
      ...j,
      lastStage: "assets",
      assets: [...j.assets, { id: crypto.randomUUID(), name: "", kind: "", why: "", hasFile: false, createdAt: Date.now() }],
    }));

  const addSketch = () =>
    update((j) => ({ ...j, lastStage: "assets", sketches: [...(j.sketches ?? []), newSketch(`Voice sketch ${(j.sketches?.length ?? 0) + 1}`)] }));

  const remove = async (a: Asset) => {
    if (a.hasFile) await deleteFile(journal.id, `asset/${a.id}`);
    update((j) => ({ ...j, assets: j.assets.filter((x) => x.id !== a.id) }));
  };

  const attach = async (id: string, file: File) => {
    setMessage(null);
    try {
      await putFile(journal.id, `asset/${id}`, file);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Couldn't save that file.");
      return;
    }
    edit(id, { hasFile: true, fileName: file.name });
  };

  return (
    <div className="stage-body">
      <p className="muted">List what goes into the project and say why each piece is there.</p>
      {journal.assets.length > 0 && (
        <ul className="asset-list">
          {journal.assets.map((a) => (
            <li key={a.id} className="asset-row">
              <label className="field">
                <span className="field-label">Asset name</span>
                <input value={a.name} onChange={(e) => edit(a.id, { name: e.target.value })} />
              </label>
              <label className="field">
                <span className="field-label">Kind</span>
                <input value={a.kind} placeholder={KIND_HINTS[journal.type]} onChange={(e) => edit(a.id, { kind: e.target.value })} />
              </label>
              <label className="field asset-why">
                <span className="field-label">Why it&apos;s here</span>
                <textarea rows={2} value={a.why} onChange={(e) => edit(a.id, { why: e.target.value })} />
                {!a.why.trim() && <span className="field-hint muted">Say why this earns its place.</span>}
              </label>
              <div className="asset-file">
                {a.hasFile ? (
                  <span>{a.fileName ?? "file attached"}{a.fileElsewhere && <span className="muted"> · File is on your other device</span>}</span>
                ) : (
                  <label className="link attach">
                    Attach a file
                    <input
                      type="file"
                      hidden
                      data-testid="asset-file-input"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        if (f) void attach(a.id, f);
                      }}
                    />
                  </label>
                )}
                <button type="button" className="link danger" aria-label={`Delete ${a.name || "asset"}`} onClick={() => void remove(a)}>
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {message && <p className="error" role="alert">{message}</p>}
      <div className="row">
        <button type="button" className="btn" onClick={add}>Add asset</button>
      </div>
      {journal.type === "music" && (
        <section className="sketch-section" aria-label="Voice sketches">
          <p className="sketch-heading">Voice sketches</p>
          <p className="muted">Hum or sing a part, loop it, then layer more on top.</p>
          {(journal.sketches ?? []).map((s) => (
            <VoiceSketch key={s.id} journal={journal} sketch={s} update={update} engine={engine} />
          ))}
          <div className="row">
            <button type="button" className="btn" onClick={addSketch}>Add voice sketch</button>
          </div>
        </section>
      )}
    </div>
  );
}

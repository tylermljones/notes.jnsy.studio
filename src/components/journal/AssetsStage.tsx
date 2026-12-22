"use client";

import { useState } from "react";
import { newSketch, type Asset, type JournalType } from "@/lib/journal";
import { deleteFile, putFile } from "@/lib/journalDb";
import { OtherDevicePicture, pictureElsewhere } from "./OtherDevicePicture";
import type { AudioStageProps } from "./stage";
import { VoiceSketch } from "./VoiceSketch";

const ELSEWHERE = <span className="muted"> · File is on your other device</span>;

const KIND_HINTS: Record<JournalType, string> = {
  music: "drums, bass, vocal, synth, sample",
  software: "component, API, data, copy",
  visual: "photo, illustration, type, texture",
  other: "whatever fits",
};

/** What the project is made from, and why each piece earns its place. */
export function AssetsStage({ journal, update }: AudioStageProps) {
  const [message, setMessage] = useState<string | null>(null);

  const edit = (id: string, patch: Partial<Asset>) =>
    update((j) => ({ ...j, lastStage: "assets", assets: j.assets.map((a) => (a.id === id ? { ...a, ...patch } : a)) }));

  const add = () =>
    update((j) => ({
      ...j,
      lastStage: "assets",
      assets: [...j.assets, { id: crypto.randomUUID(), name: "", kind: "", why: "", hasFile: false, createdAt: Date.now() }],
    }));

  // A song keeps one tempo, so a new section starts from the last card's BPM and click.
  const addSketch = () =>
    update((j) => {
      const all = j.sketches ?? [];
      return { ...j, lastStage: "assets", sketches: [...all, newSketch(`Voice sketch ${all.length + 1}`, Date.now(), all[all.length - 1])] };
    });

  const moveSketch = (id: string, by: -1 | 1) =>
    update((j) => {
      const all = [...(j.sketches ?? [])];
      const from = all.findIndex((s) => s.id === id);
      const to = from + by;
      if (from < 0 || to < 0 || to >= all.length) return j;
      [all[from], all[to]] = [all[to], all[from]];
      return { ...j, lastStage: "assets", sketches: all };
    });

  const remove = async (a: Asset) => {
    if (a.hasFile) await deleteFile(journal.id, `asset/${a.id}`);
    update((j) => ({ ...j, assets: j.assets.filter((x) => x.id !== a.id) }));
  };

  const elsewhereFile = (a: Asset) => {
    const picture = pictureElsewhere(journal, `asset/${a.id}`);
    return picture ? (
      <OtherDevicePicture journalId={journal.id} slot={picture.slot} version={picture.version} alt={a.name || a.fileName || "Asset"} fallback={ELSEWHERE} />
    ) : (
      ELSEWHERE
    );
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
                  <span>
                    {a.fileName ?? "file attached"}
                    {a.fileElsewhere && elsewhereFile(a)}
                  </span>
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
          <p className="muted">Hum or sing a part, loop it, then layer more on top. Use one card per section of the song.</p>
          {(journal.sketches ?? []).map((s, i, all) => (
            <VoiceSketch
              key={s.id}
              journal={journal}
              sketch={s}
              update={update}
              onMove={{ up: i > 0 ? () => moveSketch(s.id, -1) : undefined, down: i < all.length - 1 ? () => moveSketch(s.id, 1) : undefined }}
            />
          ))}
          <div className="row">
            <button type="button" className="btn" onClick={addSketch}>Add voice sketch</button>
          </div>
        </section>
      )}
    </div>
  );
}

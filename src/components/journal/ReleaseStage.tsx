"use client";

import { useEffect, useRef, useState } from "react";
import { matchGainDb } from "@/lib/dsp";
import { formatBytes } from "@/lib/format";
import { analyseReference } from "@/lib/importStems";
import { addressFor } from "@/lib/shownFile";
import { AUDIO_FORMATS_LABEL, isAudioFileName, NOT_AUDIO_MESSAGE } from "@/lib/stems";
import { toolsFor, type FileRef } from "@/lib/journal";
import { deleteFile, getFile, putFile } from "@/lib/journalDb";
import { MediaBoard } from "./MediaBoard";
import { NotesField } from "./NotesField";
import { OtherDevicePicture, pictureElsewhere } from "./OtherDevicePicture";
import type { AudioStageProps } from "./stage";
import type { AudioSession } from "./useAudioSession";

type Which = "draft" | "final";

/** Plain words for how much louder or quieter the final is. */
export function describeLevel(diffDb: number) {
  if (Math.abs(diffDb) < 0.1) return "Final is about the same loudness as the draft";
  return `Final is ${Math.abs(diffDb).toFixed(1)} dB ${diffDb > 0 ? "louder" : "quieter"} than the draft`;
}

/** A stored file shown as an image, video, audio player or a download, depending on what it is. */
function Preview({ blob, label, name, type }: { blob: Blob; label: string; name: string; type: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let made: string | null = null;
    let cancelled = false;
    void addressFor(blob).then((u) => {
      if (cancelled) return URL.revokeObjectURL(u);
      made = u;
      setUrl(u);
    });
    return () => {
      cancelled = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [blob]);
  if (!url) return null;
  const alt = `${label}: ${name}`;
  if (type.startsWith("image/")) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="release-img" src={url} alt={alt} />;
  }
  if (type.startsWith("video/")) return <video className="release-img" src={url} controls aria-label={alt} />;
  if (type.startsWith("audio/")) return <audio src={url} controls aria-label={alt} />;
  return (
    <a href={url} download={name}>
      {alt} (download)
    </a>
  );
}

export function ReleaseStage({ journal, update, engine, session }: AudioStageProps & { session: AudioSession }) {
  const tools = toolsFor(journal.type);
  const musicReady = tools.waveformAudit && session.status === "ready";
  const [which, setWhich] = useState<Which>("final");
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [diff, setDiff] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [blobs, setBlobs] = useState<{ draft: Blob | null; final: Blob | null }>({ draft: null, final: null });
  const fileRef = useRef<HTMLInputElement>(null);

  // A file this device once held can be left behind when the other device replaces it. It isn't deleted,
  // but it mustn't be shown or played under the new one's name.
  const draftBlob = journal.draft?.fileElsewhere ? null : blobs.draft;
  const finalBlob = journal.final?.fileElsewhere ? null : blobs.final;

  const finalAt = journal.final?.addedAt;
  // Load the stored files for a preview (other project types).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [d, f] = await Promise.all([getFile(journal.id, "draft"), getFile(journal.id, "final")]);
      if (!cancelled) setBlobs({ draft: d, final: f });
    })();
    return () => {
      cancelled = true;
    };
  }, [journal.id, finalAt, journal.draft?.addedAt]);

  // Music: put the final into the engine as the reference, matched in loudness to the draft.
  useEffect(() => {
    if (!musicReady || !finalBlob || !journal.final) {
      engine.setReference(null);
      setDiff(null);
      return;
    }
    let cancelled = false;
    const file = new File([finalBlob], journal.final.name, { type: journal.final.type });
    void analyseReference(file, engine)
      .then(({ reference, buffer }) => {
        if (cancelled || session.status !== "ready") return;
        const mixLufs = session.project.mix.integrated;
        engine.setReference(buffer, matchGainDb(mixLufs, reference.integrated));
        engine.listen(which === "final" ? "ref" : "mix");
        setDiff(reference.integrated - mixLufs);
      })
      .catch(() => !cancelled && setMessage("Couldn't read the final's audio."));
    return () => {
      cancelled = true;
      engine.setReference(null);
    };
    // `which` is applied separately below; reloading the final on every toggle would be slow.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [musicReady, finalBlob, journal.final, engine]);

  const choose = (w: Which) => {
    setWhich(w);
    if (musicReady && engine.hasReference) engine.listen(w === "final" ? "ref" : "mix");
  };

  const take = async (file: File) => {
    setMessage(null);
    if (tools.waveformAudit && !isAudioFileName(file.name)) {
      setMessage(NOT_AUDIO_MESSAGE);
      return;
    }
    setBusy(true);
    try {
      await putFile(journal.id, "final", file);
      const final: FileRef = { name: file.name, size: file.size, type: file.type, addedAt: Date.now() };
      update((j) => ({ ...j, lastStage: "release", final }));
      setWhich("final");
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Couldn't save that file.");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    await deleteFile(journal.id, "final");
    update((j) => ({ ...j, final: null }));
    setBlobs((b) => ({ ...b, final: null }));
  };

  const f = journal.final;
  const draftPicture = pictureElsewhere(journal, "draft");
  const finalPicture = pictureElsewhere(journal, "final");
  const shown = which === "final" ? f : journal.draft;
  const shownPicture = which === "final" ? finalPicture : draftPicture;
  const elsewhere = <p className="muted">File is on your other device</p>;

  return (
    <div className="stage-body">
      {f ? (
        <div className="file-card">
          <div>
            <span className="file-name">{f.name}</span>
            <span className="muted">{formatBytes(f.size)} · added {new Date(f.addedAt).toLocaleDateString()}</span>
          </div>
          <div className="row">
            <button
              type="button"
              className="link"
              onClick={() => {
                if (window.confirm("Replace the final version?")) fileRef.current?.click();
              }}
            >
              Replace
            </button>
            <button
              type="button"
              className="link danger"
              onClick={() => {
                if (window.confirm("Remove the final version?")) void remove();
              }}
            >
              Remove
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="drop small" disabled={busy} onClick={() => fileRef.current?.click()}>
          <span className="drop-title">Drop the final version</span>
          <span className="muted">{tools.waveformAudit ? AUDIO_FORMATS_LABEL : "Any file"}</span>
        </button>
      )}
      <input
        ref={fileRef}
        type="file"
        hidden
        accept={tools.draftAccept || undefined}
        data-testid="final-file-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) void take(file);
        }}
      />
      {message && <p className="error" role="alert">{message}</p>}

      <div className="ab" role="group" aria-label="Draft or final">
        <button type="button" className="ab-opt" aria-pressed={which === "draft"} disabled={tools.waveformAudit ? !musicReady : !draftBlob && !journal.draft?.fileElsewhere} onClick={() => choose("draft")}>
          Draft
        </button>
        <button type="button" className="ab-opt" aria-pressed={which === "final"} disabled={!f || (tools.waveformAudit && !musicReady)} onClick={() => choose("final")}>
          Final
        </button>
        {musicReady && f && (
          <button
            type="button"
            className="btn"
            onClick={async () => {
              await engine.toggle();
              setPlaying(engine.playing);
            }}
          >
            {playing ? "Pause" : "Play"}
          </button>
        )}
      </div>

      {musicReady && f && diff !== null && (
        <p className="muted">
          {describeLevel(diff)}. The two are played at the same loudness, so you hear the difference in sound, not volume.
        </p>
      )}
      {(!tools.waveformAudit || shown?.fileElsewhere) && (
        <div className="release-view">
          {!tools.waveformAudit && which === "final" && f && finalBlob && <Preview blob={finalBlob} label="Final" name={f.name} type={f.type} />}
          {!tools.waveformAudit && which === "draft" && journal.draft && draftBlob && <Preview blob={draftBlob} label="Draft" name={journal.draft.name} type={journal.draft.type} />}
          {shown?.fileElsewhere &&
            (shownPicture ? (
              <OtherDevicePicture
                key={which}
                journalId={journal.id}
                slot={which}
                version={shownPicture.version}
                alt={`${which === "final" ? "Final" : "Draft"}: ${shown.name}`}
                fallback={elsewhere}
              />
            ) : (
              elsewhere
            ))}
        </div>
      )}

      <MediaBoard
        journalId={journal.id}
        items={journal.releaseItems ?? []}
        onItems={(fn) => update((j) => ({ ...j, lastStage: "release", releaseItems: fn(j.releaseItems ?? []) }))}
        slotPrefix="release"
        intro="Proof it shipped: screenshots, screen recordings, audio, PDFs, and links to where it went live."
        allowVideo
        testId="release-file-input"
        refusal="Only images, screen recordings, audio, PDFs and links go here."
      />

      <NotesField
        label="What did you learn?"
        hint="What worked, what you would do again, what you would change next time."
        rows={4}
        value={journal.reflection}
        onChange={(v) => update((j) => ({ ...j, lastStage: "release", reflection: v }))}
      />
    </div>
  );
}

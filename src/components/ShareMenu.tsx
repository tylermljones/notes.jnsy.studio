"use client";

import { useEffect, useRef, useState } from "react";
import type { Project } from "@/lib/db";
import {
  buildNotesFile,
  encodeLinkHash,
  FILE_EXTENSION,
  fileBaseName,
  markersMidi,
  MAX_LINK_CHARS,
  notesAsText,
  NotesFileError,
  parseNotesFile,
  type MergeResult,
  type NotesFile,
} from "@/lib/exchange";
import { liveLinkHash } from "@/lib/live";
import { PLUGIN_DOWNLOAD_URL, PLUGIN_INSTALL_HINT, PLUGIN_PAGE_URL } from "@/lib/plugin";

type Props = {
  project: Project;
  /** Merge a notes file into this session and say what happened. */
  onMerge: (file: NotesFile) => MergeResult;
  /** Share this session by a live link. Returns the link's key. */
  onStartLive: () => string;
  /** Stop the live link for everyone. */
  onStopLive: () => Promise<void>;
};

/** Save bytes or text as a download. */
export function download(name: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** A number setting kept in localStorage. */
function useStoredNumber(key: string, initial: number) {
  const [value, setValue] = useState(initial);
  useEffect(() => {
    const v = Number(localStorage.getItem(key));
    if (localStorage.getItem(key) !== null && isFinite(v)) setValue(v);
  }, [key]);
  const set = (next: number) => {
    setValue(next);
    if (isFinite(next)) localStorage.setItem(key, String(next));
  };
  return [value, set] as const;
}

export function mergeSummary(r: MergeResult, from: string) {
  const parts: string[] = [];
  if (r.added) parts.push(`added ${r.added} ${r.added === 1 ? "note" : "notes"}`);
  if (r.updated) parts.push(`updated ${r.updated}`);
  if (!parts.length) return `Nothing new ${from}: every note was already here.`;
  let msg = `${parts.join(" and ")} ${from}.`;
  if (r.movedToMix) msg += ` ${r.movedToMix} went on the mix because their stem isn't in this session.`;
  return msg[0].toUpperCase() + msg.slice(1);
}

export function ShareMenu({ project, onMerge, onStartLive, onStopLive }: Props) {
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [openOnly, setOpenOnly] = useState(false);
  const [bpm, setBpm] = useStoredNumber("stemNotes.bpm", 120);
  const [startBar, setStartBar] = useStoredNumber("stemNotes.startBar", 1);
  const fileRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // A changed session makes an old link stale.
  useEffect(() => setLink(null), [project.notes]);

  // Close on Escape or a click outside.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const file = () => buildNotesFile(project);
  const base = fileBaseName(project.name);
  const count = project.notes.length;
  const none = count === 0;

  const makeLink = async () => {
    const hash = await encodeLinkHash(file());
    if (hash.length > MAX_LINK_CHARS) {
      setLink(null);
      setStatus("Too many notes to fit in a link. Download the .stemnotes file and send that instead.");
      return;
    }
    const url = `${location.origin}${location.pathname}#${hash}`;
    setLink(url);
    setStatus((await copy(url)) ? "Link copied. Paste it in an email or message." : "Copy the link below.");
  };

  const copyText = async () => {
    const text = notesAsText(file(), { openOnly });
    setStatus((await copy(text)) ? "Notes copied as text." : "Couldn't reach the clipboard. Try the download instead.");
  };

  const liveKey = project.live?.key;
  const liveUrl = liveKey ? `${location.origin}${location.pathname}${liveLinkHash(liveKey)}` : null;
  const startLive = async () => {
    const url = `${location.origin}${location.pathname}${liveLinkHash(onStartLive())}`;
    setStatus((await copy(url)) ? "Live link copied. Anyone who opens it sees changes as they happen." : "Live link started. Copy it below.");
  };
  const copyLive = async () => {
    if (liveUrl) setStatus((await copy(liveUrl)) ? "Live link copied." : "Copy the link below.");
  };
  const stopLive = async () => {
    if (!window.confirm("Stop this live link for everyone? The notes stay in each person's session, they just stop syncing.")) return;
    await onStopLive();
    setStatus("Live link stopped. Your notes are still here.");
  };

  const importFile = async (f: File) => {
    try {
      const parsed = parseNotesFile(await f.text());
      setStatus(mergeSummary(onMerge(parsed), `from ${f.name}`));
    } catch (e) {
      setStatus(e instanceof NotesFileError ? e.message : "Couldn't read that file.");
    }
  };

  return (
    <div className="share" ref={wrapRef}>
      <button type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        Share &amp; export
      </button>
      {open && (
        <div className="share-panel" role="dialog" aria-label="Share and export notes">
          <section>
            <h3>Send these notes</h3>
            <p className="muted">
              The link holds the notes only, never your audio. Whoever opens it drops in the same mix or stems.
            </p>
            <div className="share-row">
              <button type="button" className="btn" disabled={none} onClick={() => void makeLink()}>
                Copy link
              </button>
              <button
                type="button"
                className="btn"
                disabled={none}
                onClick={() => download(`${base}${FILE_EXTENSION}`, JSON.stringify(file(), null, 2), "application/json")}
              >
                Download {FILE_EXTENSION}
              </button>
            </div>
            {link && <input className="share-link" readOnly value={link} aria-label="Share link" onFocus={(e) => e.currentTarget.select()} />}
          </section>

          <section>
            <h3>Live link</h3>
            <p className="muted">
              Stays in step: notes added, edited or ticked off on either side show up on the other within seconds,
              including in the Stem Notes Inbox plugin. Notes are encrypted before they leave this browser, so our
              server can&apos;t read them. Anyone with the link can change them.
            </p>
            <p className="muted">
              <a className="link" href={PLUGIN_DOWNLOAD_URL}>
                Get the DAW plugin
              </a>{" "}
              (Windows VST3, <a className="link" href={PLUGIN_PAGE_URL}>about it</a>). {PLUGIN_INSTALL_HINT}
            </p>
            {liveUrl ? (
              <>
                <div className="share-row">
                  <button type="button" className="btn" onClick={() => void copyLive()}>
                    Copy live link
                  </button>
                  <button type="button" className="btn danger" onClick={() => void stopLive()}>
                    Stop sharing
                  </button>
                </div>
                <input className="share-link" readOnly value={liveUrl} aria-label="Live link" onFocus={(e) => e.currentTarget.select()} />
              </>
            ) : (
              <div className="share-row">
                <button type="button" className="btn" onClick={() => void startLive()}>
                  Start live link
                </button>
              </div>
            )}
          </section>

          <section>
            <h3>As text</h3>
            <div className="share-row">
              <button type="button" className="btn" disabled={none} onClick={() => void copyText()}>
                Copy as text
              </button>
              <button
                type="button"
                className="btn"
                disabled={none}
                onClick={() => download(`${base} notes.txt`, notesAsText(file(), { openOnly }), "text/plain")}
              >
                Download .txt
              </button>
            </div>
          </section>

          <section>
            <h3>Markers for your DAW</h3>
            <p className="muted">
              A MIDI file with a marker on each note. Import it into your project (most DAWs bring in MIDI markers). Set
              your project&apos;s tempo so they land on time. Assumes 4/4.
            </p>
            <div className="share-row">
              <label>
                Tempo{" "}
                <input
                  type="number"
                  className="share-num"
                  min={20}
                  max={400}
                  step="any"
                  value={bpm}
                  aria-label="Project tempo in BPM"
                  onChange={(e) => setBpm(e.target.valueAsNumber)}
                />{" "}
                bpm
              </label>
              <label>
                Song starts at bar{" "}
                <input
                  type="number"
                  className="share-num"
                  min={1}
                  step={1}
                  value={startBar}
                  aria-label="Bar the song starts at"
                  onChange={(e) => setStartBar(e.target.valueAsNumber)}
                />
              </label>
            </div>
            <div className="share-row">
              <button
                type="button"
                className="btn"
                disabled={none}
                onClick={() => download(`${base} markers.mid`, markersMidi(file(), { bpm, startBar, openOnly }) as BlobPart, "audio/midi")}
              >
                Download markers .mid
              </button>
            </div>
          </section>

          <label className="note-check">
            <input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} />
            Leave out notes marked done (text and markers)
          </label>

          <section>
            <h3>Bring notes in</h3>
            <div className="share-row">
              <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
                Open a {FILE_EXTENSION} file
              </button>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept={FILE_EXTENSION}
              hidden
              data-testid="notes-file-input"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void importFile(f);
              }}
            />
          </section>

          {status && (
            <p className="share-status" role="status">
              {status}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

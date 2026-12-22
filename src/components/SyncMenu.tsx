"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { newSyncKey } from "@/lib/live";
import { onPictureProblem, pictureProblem } from "@/lib/pictureSync";
import { qrFor } from "@/lib/qrCode";
import { onSyncStateChange } from "@/lib/libraryEvents";
import { startLibrarySync, stopLibrarySync, type LibrarySyncStatus } from "@/lib/librarySync";
import { getSyncState } from "@/lib/syncState";
import { syncLinkFor } from "@/lib/syncLink";
import { useOnline } from "@/lib/useOnline";
import { JoinByLink } from "./JoinByLink";

const HIDE_KEY = "stemNotes.syncMenuHidden";
const WARNING = "This link is like a password: anyone who has it can read and change your journals. The server only holds an encrypted copy it can't read.";

function Pill({ status }: { status: LibrarySyncStatus | null }) {
  // Before the first cycle reports, sync is on but has said nothing yet.
  const s = status ?? { kind: "syncing" as const };
  const text = s.kind === "syncing" ? "Syncing…" : s.kind === "synced" ? "Synced" : s.kind === "offline" ? `Offline: ${s.message}` : "Sync stopped";
  return (
    <span className={`live-pill ${s.kind}`} role="status" data-testid="sync-status">
      {text}
    </span>
  );
}

export function SyncMenu({ status, onJoinKey }: { status: LibrarySyncStatus | null; onJoinKey: (key: string) => void }) {
  // undefined = still reading; null = sync is off.
  const [key, setKey] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const online = useOnline();
  const pictures = useSyncExternalStore(onPictureProblem, pictureProblem, () => null);
  // Remembered per browser, so a linked device can keep the box out of the way.
  const [hidden, setHidden] = useState(false);
  useEffect(() => setHidden(localStorage.getItem(HIDE_KEY) === "1"), []);
  const setHiddenSaved = (h: boolean) => {
    setHidden(h);
    if (h) localStorage.setItem(HIDE_KEY, "1");
    else localStorage.removeItem(HIDE_KEY);
  };

  useEffect(() => {
    let cancelled = false;
    const read = async () => {
      const state = await getSyncState().catch(() => null);
      if (!cancelled) setKey(state?.key ?? null);
    };
    void read();
    const off = onSyncStateChange(() => void read());
    return () => {
      cancelled = true;
      off();
    };
  }, []);

  const link = key ? syncLinkFor(key, location) : "";
  const qr = useMemo(() => (link ? qrFor(link) : null), [link]);

  if (key === undefined) return null;

  const copy = async () => {
    setCopied(false);
    try {
      await navigator.clipboard.writeText(link);
      setCopyFailed(false);
      setCopied(true);
    } catch {
      // Clipboard can be blocked; show the text so it can still be copied by hand.
      setCopyFailed(true);
    }
  };

  const start = async () => {
    setError(null);
    setBusy(true);
    try {
      await startLibrarySync(newSyncKey());
    } catch {
      setError("Couldn't turn sync on in this browser.");
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    if (!window.confirm("Stop sync? This deletes the copy on the server for all your devices. The journals stay on this device.")) return;
    setError(null);
    setBusy(true);
    try {
      await stopLibrarySync();
      setCopyFailed(false);
      setCopied(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't stop sync.");
    } finally {
      setBusy(false);
    }
  };

  // Problems (offline, ended) still show the full box, so a hidden box never hides a real fault.
  const fault = status?.kind === "offline" || status?.kind === "ended";
  if (key && hidden && !fault) {
    return (
      <p className="muted sync-menu-hidden">
        Journal sync is on.{" "}
        <button type="button" className="btn" onClick={() => setHiddenSaved(false)}>
          Show sync
        </button>
      </p>
    );
  }

  return (
    <section className="notes-pending sync-menu" aria-label="Sync menu">
      <div className="sync-head">
        <strong>Journal sync</strong>
        {key && <Pill status={status} />}
        {key && (
          <button type="button" className="link sync-hide" onClick={() => setHiddenSaved(true)}>
            Hide
          </button>
        )}
      </div>
      {!key ? (
        <>
          {status?.kind === "ended" && <p>Sync was stopped. You can turn it on again to get a new private link.</p>}
          <div className="sync-part">
            <p className="sync-title">This is my first device</p>
            <p className="muted">Keep your journals in step across your devices. {WARNING}</p>
            <p>
              <button type="button" className="btn" onClick={() => void start()} disabled={busy}>
                Sync my journals
              </button>
            </p>
          </div>
          <div className="sync-part">
            <p className="sync-title">I already sync on another device</p>
            <JoinByLink onKey={onJoinKey} />
          </div>
        </>
      ) : (
        <>
          {!online && <p className="muted" role="status">You&apos;re offline. Journals save on this device and send when you&apos;re back.</p>}
          {status?.kind === "synced" && pictures && <p className="muted" role="status">{pictures}</p>}
          {/* Always visible after setup so the link can be read or typed into another device. */}
          <div className="sync-link-row">
            <input className="share-link join-input" readOnly value={link} aria-label="Private sync link" onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn" aria-label="Copy link" onClick={() => void copy()}>
              Copy
            </button>
            {copied && <span className="muted" role="status">Copied.</span>}
          </div>
          {copyFailed && <p className="muted">Couldn't copy automatically. Select the link above and copy it by hand.</p>}
          {qr && (
            <figure className="sync-qr">
              {/* Fixed black on white, whatever the theme: cameras need the contrast. */}
              <svg viewBox={`0 0 ${qr.viewSize} ${qr.viewSize}`} role="img" aria-label="Sync link QR code" data-testid="sync-qr" shapeRendering="crispEdges">
                <rect width={qr.viewSize} height={qr.viewSize} fill="#fff" />
                <path d={qr.path} fill="#000" />
              </svg>
              <figcaption className="muted">Scan with a phone camera, or press &quot;Scan QR&quot; on the join box in the installed app.</figcaption>
            </figure>
          )}
          <p className="muted sync-warning">This link works like a password: anyone with it can read and change your journals. The server only holds an encrypted copy it can&apos;t read.</p>
          <p className="sync-foot">
            <button type="button" className="link danger" onClick={() => void stop()} disabled={busy}>
              Stop sync
            </button>
          </p>
        </>
      )}
      {error && <p className="error" style={{ margin: 0 }} role="alert">{error}</p>}
    </section>
  );
}

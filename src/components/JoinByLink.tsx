"use client";

import { useEffect, useRef, useState } from "react";
import { syncKeyFrom } from "@/lib/live";
import { readQr } from "@/lib/qrScan";

const BAD_LINK = "That doesn't look like a sync link. Copy the whole private link from your other device and try again.";

/** Camera view that watches for a sync QR code and reports its key once. */
function Scanner({ onKey, onClose }: { onKey: (key: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [seenOther, setSeenOther] = useState(false);

  useEffect(() => {
    let stopped = false;
    let stream: MediaStream | null = null;
    let timer = 0;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d", { willReadFrequently: true });

    const tick = () => {
      const v = video.current;
      if (stopped || !v || !ctx) return;
      if (v.readyState >= 2 && v.videoWidth) {
        // A small copy is plenty to read a code held up to the camera, and keeps each frame cheap.
        const scale = Math.min(1, 480 / v.videoWidth);
        canvas.width = Math.round(v.videoWidth * scale);
        canvas.height = Math.round(v.videoHeight * scale);
        ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
        const text = readQr(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height);
        if (text) {
          const key = syncKeyFrom(text);
          if (key) return onKey(key);
          setSeenOther(true);
        }
      }
      timer = window.setTimeout(tick, 150);
    };

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (stopped) return stream.getTracks().forEach((t) => t.stop());
        const v = video.current;
        if (!v) return;
        v.srcObject = stream;
        await v.play();
        tick();
      } catch {
        setProblem("Couldn't use the camera. Allow camera access for this app, or paste the link instead.");
      }
    })();

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [onKey]);

  return (
    <div className="join-scan">
      {problem ? (
        <p className="error" role="alert">{problem}</p>
      ) : (
        <video ref={video} muted playsInline aria-label="Camera view" data-testid="join-video" />
      )}
      {!problem && <p className="muted" role="status">{seenOther ? "That QR code isn't a sync link. Try the one under 'Sync my journals' on your other device." : "Point the camera at the QR code on your other device."}</p>}
      <button type="button" className="btn" onClick={onClose}>
        Close camera
      </button>
    </div>
  );
}

/** Join sync from inside the app, by pasting the private link or scanning its QR code. */
export function JoinByLink({ onKey }: { onKey: (key: string) => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  // Decided after load: phones with no camera API just don't get the button.
  const [canScan, setCanScan] = useState(false);
  useEffect(() => setCanScan(!!navigator.mediaDevices?.getUserMedia), []);

  const submit = () => {
    const key = syncKeyFrom(text.trim());
    if (!key) return setError(BAD_LINK);
    setError(null);
    setText("");
    onKey(key);
  };

  const scanned = (key: string) => {
    setScanning(false);
    onKey(key);
  };

  return (
    <section className="join-by-link" aria-label="Join sync from another device">
      <p className="muted">Paste its private link{canScan ? ", or scan the QR code on its screen" : ""}.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="sync-link-row">
          <input className="share-link join-input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste the private sync link" aria-label="Sync link to join" autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          <button type="submit" className="btn" aria-label="Join with link" disabled={!text.trim()}>
            Join
          </button>
          {canScan && !scanning && (
            <button type="button" className="btn" aria-label="Scan QR code" onClick={() => setScanning(true)}>
              Scan QR
            </button>
          )}
        </div>
      </form>
      {scanning && <Scanner onKey={scanned} onClose={() => setScanning(false)} />}
      {error && <p className="error" style={{ margin: 0 }} role="alert">{error}</p>}
    </section>
  );
}

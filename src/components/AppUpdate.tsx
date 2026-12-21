"use client";

import { useEffect, useRef, useState } from "react";

// Registers the offline worker and, when a new build is waiting, asks before swapping so nobody loses work mid-entry.
export default function AppUpdate() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  const reloaded = useRef(false);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    const sw = navigator.serviceWorker;
    let reg: ServiceWorkerRegistration | undefined;

    // Only offer an update when a worker already controls the page. On first install there is nothing to replace.
    const offer = (r: ServiceWorkerRegistration) => {
      if (r.waiting && sw.controller) setWaiting(r.waiting);
    };
    const onControllerChange = () => {
      if (reloaded.current || !reloadRequested.requested) return;
      reloaded.current = true;
      location.reload();
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") reg?.update().catch(() => {});
    };

    sw.addEventListener("controllerchange", onControllerChange);
    document.addEventListener("visibilitychange", onVisible);
    sw.register("/sw.js").then((r) => {
      reg = r;
      offer(r);
      r.addEventListener("updatefound", () => {
        const next = r.installing;
        next?.addEventListener("statechange", () => {
          if (next.state === "installed") offer(r);
        });
      });
    }).catch(() => {});

    return () => {
      sw.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (!waiting) return null;
  return (
    <div className="update-banner" role="status">
      <span>New version ready.</span>
      <button
        className="btn"
        onClick={() => {
          reloadRequested.requested = true;
          waiting.postMessage({ type: "SKIP_WAITING" });
        }}
      >
        Reload
      </button>
    </div>
  );
}

// Module-level flag: a controllerchange from first install must not reload the page, only one the person asked for.
const reloadRequested = { requested: false };

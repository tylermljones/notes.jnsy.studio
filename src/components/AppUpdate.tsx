"use client";

import { useEffect, useRef, useState } from "react";

// Registers the offline worker and, when a new build is waiting, asks before swapping so nobody loses work mid-entry.
export default function AppUpdate() {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  // Another tab took the update: this page is still running old code, so it can only reload.
  const [stale, setStale] = useState(false);
  const reloaded = useRef(false);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const sw = navigator.serviceWorker;
    // Dev server on a port that once ran the production build must not be served stale cached files.
    if (process.env.NODE_ENV !== "production") {
      sw.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
      return;
    }
    const hadController = !!sw.controller;
    let reg: ServiceWorkerRegistration | undefined;

    // Only offer an update when a worker already controls the page. On first install there is nothing to replace.
    const offer = (r: ServiceWorkerRegistration) => {
      if (r.waiting && sw.controller) setWaiting(r.waiting);
    };
    const onControllerChange = () => {
      if (reloadRequested.requested) {
        if (reloaded.current) return;
        reloaded.current = true;
        location.reload();
        return;
      }
      // First install also fires this, but then there is no old code to replace.
      if (hadController) {
        setWaiting(null);
        setStale(true);
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") reg?.update().catch(() => {});
    };

    sw.addEventListener("controllerchange", onControllerChange);
    document.addEventListener("visibilitychange", onVisible);
    sw.register("/sw.js").then((r) => {
      reg = r;
      offer(r);
      const watch = (next: ServiceWorker | null) => {
        next?.addEventListener("statechange", () => {
          if (next.state === "installed") offer(r);
        });
      };
      // An update found before register() resolved has no updatefound event left to hear.
      watch(r.installing);
      r.addEventListener("updatefound", () => watch(r.installing));
    }).catch(() => {});

    return () => {
      sw.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (stale) {
    return (
      <div className="update-banner" role="status">
        <span>Reload to finish updating.</span>
        <button className="btn" onClick={() => location.reload()}>Reload</button>
      </div>
    );
  }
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

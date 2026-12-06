"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { Project } from "@/lib/db";
import { mergeNotes3 } from "@/lib/live";
import { LiveSync, type LiveStatus } from "@/lib/liveSync";

/** Runs the live link for a session while it has one. Returns its status for the header. */
export function useLiveSync(project: Project, setProject: Dispatch<SetStateAction<Project>>, onEnded: (message: string) => void) {
  const latest = useRef(project);
  latest.current = project;
  const ended = useRef(onEnded);
  ended.current = onEnded;
  const sync = useRef<LiveSync | null>(null);
  const [status, setStatus] = useState<LiveStatus | null>(null);
  const key = project.live?.key;

  useEffect(() => {
    if (!key) {
      setStatus(null);
      return;
    }
    const set = (fn: (p: Project) => Project) =>
      setProject((p) => {
        const next = fn(p);
        latest.current = next;
        return next;
      });
    const s = new LiveSync(key, {
      get: () => latest.current,
      // Keep any edit made while the sync was in flight.
      onNotes: (before, after) => set((p) => ({ ...p, notes: mergeNotes3(before, p.notes, after) })),
      onState: (live) => set((p) => (p.live?.key === live.key ? { ...p, live } : p)),
      onStatus: (st) => {
        if (st.kind === "ended") {
          set((p) => (p.live?.key === key ? { ...p, live: undefined } : p));
          ended.current(`${st.message} Your notes are still here.`);
        } else setStatus(st);
      },
    });
    sync.current = s;
    setStatus({ kind: "syncing" });
    return () => {
      s.stop();
      sync.current = null;
    };
  }, [key, setProject]);

  // Send local edits soon after they happen.
  useEffect(() => {
    sync.current?.nudge();
  }, [project.notes, project.stems]);

  return status;
}

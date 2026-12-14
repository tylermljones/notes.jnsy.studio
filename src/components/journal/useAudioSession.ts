"use client";

import { useEffect, useState } from "react";
import type { Project } from "@/lib/db";
import type { Engine } from "@/lib/engine";
import type { Journal } from "@/lib/journal";
import { toolsFor } from "@/lib/journal";
import { openAudioSession } from "@/lib/session";

export type AudioSession =
  | { status: "none" }
  | { status: "loading"; progress: number }
  | { status: "missing" }
  | { status: "ready"; project: Project };

/**
 * Open a music journal's draft once, so the audit and the release can both use it.
 * Other types, and journals with no draft yet, have no session.
 */
export function useAudioSession(journal: Journal | null, engine: Engine): AudioSession {
  const sessionId = journal && toolsFor(journal.type).waveformAudit ? journal.draft?.sessionId : undefined;
  const [state, setState] = useState<AudioSession>({ status: "none" });

  useEffect(() => {
    if (!sessionId) {
      setState({ status: "none" });
      return;
    }
    const abort = new AbortController();
    setState({ status: "loading", progress: 0 });
    openAudioSession(sessionId, engine, {
      signal: abort.signal,
      onProgress: (p) => !abort.signal.aborted && setState({ status: "loading", progress: p.overall }),
    })
      .then((project) => !abort.signal.aborted && setState({ status: "ready", project }))
      .catch((e) => {
        if (!abort.signal.aborted) {
          console.warn(e);
          setState({ status: "missing" });
        }
      });
    return () => {
      abort.abort();
      engine.pause();
    };
  }, [sessionId, engine]);

  return state;
}

"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Journal } from "@/lib/journal";
import { onRemoteApplied, registerEditor } from "@/lib/libraryEvents";
import { loadJournal, saveJournal, StorageFullError } from "@/lib/journalDb";

export type UpdateJournal = (fn: (j: Journal) => Journal) => void;

const SAVE_DELAY_MS = 400;

/**
 * Load a journal and keep it saved. `update` changes it at once and saves after a short pause,
 * and saves again when the page is hidden or closed so nothing typed is lost.
 */
export function useJournal(id: string) {
  const [journal, setJournal] = useState<Journal | null>(null);
  const [missing, setMissing] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const latest = useRef<Journal | null>(null);
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flush = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current || !latest.current) return;
    dirty.current = false;
    try {
      await saveJournal(latest.current);
      setSaveError(null);
    } catch (e) {
      dirty.current = true;
      setSaveError(e instanceof StorageFullError ? e.message : "Couldn't save. Your browser may be blocking storage.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadJournal(id).then((j) => {
      if (cancelled) return;
      latest.current = j;
      setJournal(j);
      setMissing(!j);
    });
    // Sync can change this journal from another device: show the merged copy.
    const offRemote = onRemoteApplied((ids) => {
      if (!ids.includes(id) || dirty.current) return;
      void loadJournal(id).then((j) => {
        if (cancelled || dirty.current) return;
        latest.current = j;
        setJournal(j);
        setMissing(!j);
      });
    });
    const offEditor = registerEditor(id, { isDirty: () => dirty.current, flush });
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      cancelled = true;
      offRemote();
      offEditor();
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      void flush();
    };
  }, [id, flush]);

  const update: UpdateJournal = useCallback(
    (fn) => {
      if (!latest.current) return;
      latest.current = { ...fn(latest.current), updatedAt: Date.now() };
      dirty.current = true;
      setJournal(latest.current);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), SAVE_DELAY_MS);
    },
    [flush],
  );

  return { journal, update, saveError, missing, flush };
}

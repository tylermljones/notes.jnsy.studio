"use client";

import { useEffect, useState } from "react";
import { onSyncStateChange } from "@/lib/libraryEvents";
import { LibrarySync, type LibrarySyncStatus } from "@/lib/librarySync";
import { clearSyncState, getSyncState } from "@/lib/syncState";

/**
 * Runs journal sync while a sync record exists. Mount it once, high up.
 * Turning sync on or off elsewhere in the app fires `syncStateChanged`, which makes this re-read the record.
 */
export function useLibrarySync(): LibrarySyncStatus | null {
  const [status, setStatus] = useState<LibrarySyncStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    let sync: LibrarySync | null = null;
    let runningKey: string | null = null;

    const check = async () => {
      const state = await getSyncState().catch(() => null);
      if (cancelled) return;
      const key = state?.key ?? null;
      if (key === runningKey) return;
      sync?.stop();
      sync = null;
      runningKey = key;
      if (!key) return setStatus(null);
      sync = new LibrarySync(key, (s) => {
        if (cancelled) return;
        setStatus(s);
        // The room is gone, so there is nothing left to sync with; forget it so we stop asking.
        if (s.kind === "ended") void clearSyncState().then(() => (runningKey = null));
      });
    };

    void check();
    const off = onSyncStateChange(() => void check());
    return () => {
      cancelled = true;
      off();
      sync?.stop();
    };
  }, []);

  return status;
}

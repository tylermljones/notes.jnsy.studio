"use client";

import { useEffect, useState } from "react";
import { fetchPicture } from "@/lib/pictureSync";
import { getSyncState } from "@/lib/syncState";

// The words about a file can arrive before the other device has uploaded its picture, so ask again a few times.
const RETRY_MS = [5_000, 20_000, 60_000];

/** The copy of a picture whose original is on another device. With sync off, only a copy kept earlier. */
export async function loadSyncedPicture(journalId: string, slot: string, version: string): Promise<Blob | null> {
  const state = await getSyncState().catch(() => null);
  return fetchPicture(state?.key ?? null, { journalId, slot, version });
}

/** Look for the picture until it turns up or the tries run out. Returns a way to stop looking. */
export function watchSyncedPicture(journalId: string, slot: string, version: string, found: (blob: Blob) => void): () => void {
  let stopped = false;
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempt = async () => {
    const blob = await loadSyncedPicture(journalId, slot, version);
    if (stopped) return;
    if (blob) found(blob);
    else if (tries < RETRY_MS.length) timer = setTimeout(() => void attempt(), RETRY_MS[tries++]);
  };
  void attempt();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

export function useSyncedPicture(journalId: string, slot: string, version: string, wanted: boolean): Blob | null {
  // Kept with the name it was asked for, so a replaced draft or final never shows the old picture.
  const name = `${journalId}/${slot}@${version}`;
  const [got, setGot] = useState<{ name: string; blob: Blob } | null>(null);
  useEffect(() => {
    if (!wanted) return;
    return watchSyncedPicture(journalId, slot, version, (blob) => setGot({ name, blob }));
  }, [journalId, slot, version, wanted, name]);
  return wanted && got?.name === name ? got.blob : null;
}

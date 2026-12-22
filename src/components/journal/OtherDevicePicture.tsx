"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { Journal } from "@/lib/journal";
import { picturesIn, type PictureRef } from "@/lib/pictures";
import { useSyncedPicture } from "./useSyncedPicture";

/** The picture in this slot, if its original is on another device. */
export const pictureElsewhere = (journal: Journal, slot: string): PictureRef | undefined =>
  picturesIn(journal).find((p) => p.elsewhere && p.slot === slot);

type Props = {
  journalId: string;
  slot: string;
  version: string;
  alt: string;
  /** Shown until there is a picture. */
  fallback?: ReactNode;
};

export function OtherDevicePicture({ journalId, slot, version, alt, fallback = null }: Props) {
  const blob = useSyncedPicture(journalId, slot, version, true);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) return setUrl(null);
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  if (!url) return <>{fallback}</>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img className="release-img other-device" src={url} alt={alt} />;
}

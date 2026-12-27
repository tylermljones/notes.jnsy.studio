"use client";

import { useEffect, useRef, useState } from "react";
import { droppedLink } from "@/lib/dropLink";
import { embedFor } from "@/lib/embeds";
import { itemHasFile, MAX_AUDIO_BYTES, MAX_IMAGE_BYTES, MAX_PDF_BYTES, MAX_VIDEO_BYTES, safeUrl, type TasteItem } from "@/lib/journal";
import { deleteFile, getFile, putFile } from "@/lib/journalDb";
import { addressFor } from "@/lib/shownFile";
import { AUDIO_ACCEPT, isAudioFileName } from "@/lib/stems";
import { useOnline } from "@/lib/useOnline";
import { watchSyncedPicture } from "./useSyncedPicture";

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
const isAudio = (f: File) => f.type.startsWith("audio/") || isAudioFileName(f.name);

type Preview = { title?: string; site?: string; bandcamp?: string; pins?: number; image?: Blob };

const toBlob = (img: { type: string; data: string }) => new Blob([Uint8Array.from(atob(img.data), (c) => c.charCodeAt(0))], { type: img.type });

/** Lays a Pinterest board's pictures out like Pinterest's own board card: one big picture and a column of smaller ones. */
async function decodePicture(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function composeCollage(pictures: Blob[]): Promise<Blob> {
  const W = 640;
  const H = 480;
  const gap = 4;
  // A picture that won't decode is left out rather than spoiling the whole collage.
  const settled = await Promise.allSettled(pictures.map(decodePicture));
  const bitmaps = settled.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  if (bitmaps.length < 2) throw new Error("Too few pictures to join.");
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#f4f3ef";
  ctx.fillRect(0, 0, W, H);
  const bigW = Math.round(W * 0.66);
  const sideX = bigW + gap;
  const sideW = W - sideX;
  const side = bitmaps.slice(1);
  const cellH = (H - gap * (side.length - 1)) / side.length;
  // Draw a picture to fill a box, cropping the overflow (like object-fit: cover).
  const cover = (bm: HTMLImageElement, x: number, y: number, w: number, h: number) => {
    const scale = Math.max(w / bm.naturalWidth, h / bm.naturalHeight);
    const sw = w / scale;
    const sh = h / scale;
    ctx.drawImage(bm, (bm.naturalWidth - sw) / 2, (bm.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
  };
  cover(bitmaps[0], 0, 0, bigW, H);
  side.forEach((bm, i) => cover(bm, sideX, i * (cellH + gap), sideW, cellH));
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("No collage."))), "image/jpeg", 0.85));
}

/** Asks our own server for a link's title and picture. Null when there is none; a link still works without one. */
async function fetchPreview(url: string): Promise<Preview | null> {
  try {
    const res = await fetch(`/api/preview?url=${encodeURIComponent(url)}`);
    if (!res.ok) return null;
    const d = (await res.json()) as {
      title?: string;
      site?: string;
      bandcamp?: string;
      pins?: number;
      image?: { type: string; data: string };
      images?: { type: string; data: string }[];
    };
    let image: Blob | undefined;
    if (d.images && d.images.length >= 2) {
      try {
        image = await composeCollage(d.images.map(toBlob));
      } catch {
        /* fall through to the single picture */
      }
    }
    if (!image && (d.image || d.images?.[0])) image = toBlob((d.image ?? d.images?.[0])!);
    return { title: d.title, site: d.site, bandcamp: d.bandcamp, pins: d.pins, image };
  } catch {
    return null;
  }
}

type Props = {
  journalId: string;
  items: TasteItem[];
  /** Change the list. The caller decides where it is kept. */
  onItems: (fn: (items: TasteItem[]) => TasteItem[]) => void;
  /** Where the files are stored: `${slotPrefix}/${item id}`. */
  slotPrefix: string;
  intro: string;
  allowVideo: boolean;
  testId: string;
  /** Said when a file that isn't allowed is added. */
  refusal: string;
};

const ELSEWHERE = "File is on your other device";

/** A board of links (with previews and players), images, audio, PDFs and (optionally) screen recordings, kept in the browser. Used for the mood board and the release evidence. */
export function MediaBoard({ journalId, items, onItems, slotPrefix, intro, allowVideo, testId, refusal }: Props) {
  const online = useOnline();
  const [address, setAddress] = useState("");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  const [playing, setPlaying] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<Set<string>>(new Set());
  const fileRef = useRef<HTMLInputElement>(null);
  const created = useRef<string[]>([]);
  // The latest list, for work that finishes after the person has already moved on (a preview arriving for a deleted link).
  const itemsRef = useRef(items);
  itemsRef.current = items;

  // Show each stored file through a temporary address, and let go of it when it's no longer needed.
  const fileIds = items.filter(itemHasFile).map((t) => `${t.id}:${t.kind}`).join(",");
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next = new Map<string, string>();
      for (const entry of fileIds ? fileIds.split(",") : []) {
        const [id, kind] = entry.split(":");
        const stored = await getFile(journalId, `${slotPrefix}/${id}`);
        if (stored) {
          // A PDF is always shown as a PDF, whatever a backup file claims it is, so it can never run as a page.
          const blob = kind === "pdf" ? new Blob([stored], { type: "application/pdf" }) : stored;
          const url = await addressFor(blob);
          created.current.push(url);
          next.set(id, url);
        }
      }
      if (!cancelled) setUrls(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [journalId, slotPrefix, fileIds]);
  useEffect(() => () => created.current.forEach((u) => URL.revokeObjectURL(u)), []);

  // Pictures whose originals are on another device: show the synced copy once it arrives.
  const [synced, setSynced] = useState<Map<string, string>>(new Map());
  const syncedUrls = useRef(new Map<string, string>());
  const elsewhereIds = items.filter((t) => t.fileElsewhere && (t.kind === "image" || (t.kind === "link" && t.preview?.hasImage))).map((t) => t.id).join(",");
  useEffect(() => {
    const stops = (elsewhereIds ? elsewhereIds.split(",") : [])
      .filter((id) => !syncedUrls.current.has(id))
      .map((id) =>
        watchSyncedPicture(journalId, `${slotPrefix}/${id}`, "", (blob) => {
          const url = URL.createObjectURL(blob);
          created.current.push(url);
          syncedUrls.current.set(id, url);
          setSynced(new Map(syncedUrls.current));
        }),
      );
    return () => stops.forEach((stop) => stop());
  }, [journalId, slotPrefix, elsewhereIds]);

  const add = (item: TasteItem) => onItems((list) => [...list, item]);

  const addLink = () => {
    setMessage(null);
    const url = safeUrl(address);
    if (!url) {
      setMessage("That doesn't look like a web address. Use a link that starts with http or https, or a plain domain like example.com.");
      return;
    }
    addUrl(url, title.trim(), note.trim());
    setAddress("");
    setTitle("");
    setNote("");
  };

  const addUrl = (url: string, typedTitle = "", typedNote = "") => {
    const id = crypto.randomUUID();
    add({ id, kind: "link", url, title: typedTitle || hostOf(url), note: typedNote, createdAt: Date.now() });
    void addPreview(id, url, !typedTitle);
  };

  // A drag that started on this page (a card's own picture or link) must not come back as a new item.
  const ownDrag = useRef(false);
  useEffect(() => {
    const start = () => (ownDrag.current = true);
    const end = () => (ownDrag.current = false);
    document.addEventListener("dragstart", start);
    document.addEventListener("dragend", end);
    return () => {
      document.removeEventListener("dragstart", start);
      document.removeEventListener("dragend", end);
    };
  }, []);

  // Fetch the page's title and picture after the link is already on the board, so adding never waits on another site.
  const addPreview = async (id: string, url: string, useTheirTitle: boolean) => {
    const gone = () => !itemsRef.current.some((t) => t.id === id);
    setPending((p) => new Set(p).add(id));
    try {
      const found = await fetchPreview(url);
      if (!found || gone()) return;
      let hasImage = false;
      if (found.image) {
        try {
          await putFile(journalId, `${slotPrefix}/${id}`, found.image);
          hasImage = true;
        } catch {
          /* no room for the picture: keep the link without one */
        }
      }
      if (gone()) {
        if (hasImage) await deleteFile(journalId, `${slotPrefix}/${id}`);
        return;
      }
      onItems((list) =>
        list.map((t) =>
          t.id === id
            ? { ...t, title: useTheirTitle && found.title ? found.title : t.title, preview: { site: found.site, hasImage, bandcamp: found.bandcamp, pins: found.pins } }
            : t,
        ),
      );
    } finally {
      setPending((p) => {
        const next = new Set(p);
        next.delete(id);
        return next;
      });
    }
  };

  const addImages = async (files: File[]) => {
    setMessage(null);
    for (const f of files) {
      const isVideo = allowVideo && f.type.startsWith("video/");
      const kind: TasteItem["kind"] = isVideo ? "video" : f.type.startsWith("image/") ? "image" : isPdf(f) ? "pdf" : isAudio(f) ? "audio" : "link";
      if (kind === "link") {
        setMessage(refusal);
        continue;
      }
      const [limit, tooBig] = ({
        video: [MAX_VIDEO_BYTES, "That recording is over 500 MB."],
        image: [MAX_IMAGE_BYTES, "That image is over 15 MB."],
        pdf: [MAX_PDF_BYTES, "That PDF is over 50 MB."],
        audio: [MAX_AUDIO_BYTES, "That audio file is over 200 MB."],
      } as Record<typeof kind, [number, string]>)[kind];
      if (f.size > limit) {
        setMessage(tooBig);
        continue;
      }
      const id = crypto.randomUUID();
      try {
        await putFile(journalId, `${slotPrefix}/${id}`, f);
      } catch (e) {
        setMessage(e instanceof Error ? e.message : "Couldn't save that file.");
        continue;
      }
      add({ id, kind, title: f.name.replace(/\.[^.]+$/, "") || kind, note: "", createdAt: Date.now() });
    }
  };

  const remove = async (item: TasteItem) => {
    if (itemHasFile(item)) await deleteFile(journalId, `${slotPrefix}/${item.id}`);
    onItems((list) => list.filter((t) => t.id !== item.id));
  };
  const edit = (id: string, patch: Partial<TasteItem>) =>
    onItems((list) => list.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  return (
    <div
      className="stage-body media-board"
      onPaste={(e) => {
        const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
        if (files.length) {
          e.preventDefault();
          void addImages(files);
        }
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        // Text dragged into one of the boxes should just go in the box.
        const inBox = e.target instanceof HTMLInputElement && !e.dataTransfer.files.length;
        if (inBox) return;
        // Also stops the browser leaving the journal to open whatever was dropped.
        e.preventDefault();
        e.stopPropagation();
        if (ownDrag.current) return;
        // A picture dragged from a web page brings its address too. Keep the address, so the source isn't lost.
        const url = droppedLink(e.dataTransfer);
        if (url) {
          setMessage(null);
          addUrl(url);
        } else if (e.dataTransfer.files.length) {
          void addImages([...e.dataTransfer.files]);
        }
      }}
    >
      <p className="muted">{intro}</p>
      <form
        className="taste-add"
        onSubmit={(e) => {
          e.preventDefault();
          addLink();
        }}
      >
        <label className="field">
          <span className="field-label">Link address</span>
          <input value={address} placeholder="example.com/something-i-love" onChange={(e) => setAddress(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Link title</span>
          <input value={title} placeholder="optional" onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">Why it&apos;s here</span>
          <input value={note} placeholder="optional" onChange={(e) => setNote(e.target.value)} />
        </label>
        <div className="row">
          <button type="submit" className="btn">Add link</button>
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}>{allowVideo ? "Add images, recordings, audio or PDFs" : "Add images, audio or PDFs"}</button>
        </div>
      </form>
      <input
        ref={fileRef}
        type="file"
        accept={`${allowVideo ? "image/*,video/*" : "image/*"},${AUDIO_ACCEPT},application/pdf,.pdf`}
        multiple
        hidden
        data-testid={testId}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          void addImages(files);
        }}
      />
      {message && <p className="error" role="alert">{message}</p>}

      {items.length > 0 && (
        <ul className="taste-grid">
          {items.map((t) => {
            const href = t.kind === "link" ? safeUrl(t.url ?? "") : null;
            const embed = href ? embedFor(href, t.preview?.bandcamp) : null;
            // This device's own file wins over a synced copy.
            const file = urls.get(t.id) ?? synced.get(t.id);
            const wide = !!embed || t.kind === "pdf" || t.kind === "audio";
            return (
              <li key={t.id} className={`taste-card${wide ? " wide" : ""}`}>
                {t.kind === "image" && (file ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={file} alt={t.title} />
                ) : (
                  <div className="taste-missing muted">{t.fileElsewhere ? ELSEWHERE : "File missing"}</div>
                ))}
                {t.kind === "video" && (file ? <video src={file} controls aria-label={t.title} /> : <div className="taste-missing muted">{t.fileElsewhere ? ELSEWHERE : "File missing"}</div>)}
                {t.kind === "audio" && (file ? <audio src={file} controls aria-label={t.title} /> : <div className="taste-missing muted">{t.fileElsewhere ? ELSEWHERE : "File missing"}</div>)}
                {t.kind === "pdf" &&
                  (file ? (
                    <>
                      <iframe className="taste-pdf" src={file} title={t.title} />
                      <a href={file} target="_blank" rel="noopener noreferrer" className="taste-host">Open {t.title}.pdf in a new tab</a>
                    </>
                  ) : (
                    <div className="taste-missing muted">{t.fileElsewhere ? ELSEWHERE : "File missing"}</div>
                  ))}
                {embed &&
                  (!online ? (
                    <p className="muted taste-missing">Needs a connection to play.</p>
                  ) : playing.has(t.id) ? (
                    <iframe
                      className="taste-embed"
                      src={embed.src}
                      title={`${t.title} player`}
                      style={embed.height ? { height: embed.height } : { aspectRatio: "16 / 9" }}
                      allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                      allowFullScreen
                      loading="lazy"
                      // Players are only given what they need. Some (YouTube) refuse to play with no referrer at all.
                      referrerPolicy="strict-origin-when-cross-origin"
                      sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"
                    />
                  ) : (
                    <button
                      type="button"
                      className="embed-poster"
                      style={embed.height ? { height: Math.min(embed.height, 200) } : { aspectRatio: "16 / 9" }}
                      aria-label={`${embed.action} ${t.title}`}
                      onClick={() => setPlaying((p) => new Set(p).add(t.id))}
                    >
                      {file && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={file} alt="" />
                      )}
                      <span className="embed-play" aria-hidden="true">{embed.action === "Play" ? "▶" : "View"}</span>
                    </button>
                  ))}
                {t.kind === "link" && !embed && file && href && (
                  <a href={href} target="_blank" rel="noopener noreferrer" tabIndex={-1} aria-hidden="true" className="taste-thumb">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={file} alt="" />
                  </a>
                )}
                {t.kind === "link" &&
                  (href ? (
                    <a href={href} target="_blank" rel="noopener noreferrer">{t.title}</a>
                  ) : (
                    // A link from an imported backup that isn't a web address: show the words, never make it clickable.
                    <span>{t.title}</span>
                  ))}
                {t.kind === "link" && href && (
                  <span className="muted taste-host">
                    {t.preview?.site ? `${t.preview.site} · ` : ""}
                    {t.preview?.pins !== undefined ? `${t.preview.pins} ${t.preview.pins === 1 ? "pin" : "pins"} · ` : ""}
                    {hostOf(href)}
                    {pending.has(t.id) ? " · getting preview…" : ""}
                  </span>
                )}
                <input
                  className="taste-note"
                  value={t.note}
                  aria-label={`Note on ${t.title}`}
                  placeholder="why it's here"
                  onChange={(e) => edit(t.id, { note: e.target.value })}
                />
                <button type="button" className="link danger" aria-label={`Delete ${t.title}`} onClick={() => void remove(t)}>
                  Delete
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES, safeUrl, type TasteItem } from "@/lib/journal";
import { deleteFile, getFile, putFile } from "@/lib/journalDb";

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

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

/** A board of links, images and (optionally) screen recordings, kept in the browser. Used for the mood board and the release evidence. */
export function MediaBoard({ journalId, items, onItems, slotPrefix, intro, allowVideo, testId, refusal }: Props) {
  const [address, setAddress] = useState("");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  const fileRef = useRef<HTMLInputElement>(null);
  const created = useRef<string[]>([]);

  // Show each stored image through a temporary address, and let go of it when it's no longer needed.
  const imageIds = items.filter((t) => t.kind !== "link").map((t) => t.id).join(",");
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next = new Map<string, string>();
      for (const id of imageIds ? imageIds.split(",") : []) {
        const blob = await getFile(journalId, `${slotPrefix}/${id}`);
        if (blob) {
          const url = URL.createObjectURL(blob);
          created.current.push(url);
          next.set(id, url);
        }
      }
      if (!cancelled) setUrls(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [journalId, slotPrefix, imageIds]);
  useEffect(() => () => created.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const add = (item: TasteItem) => onItems((list) => [...list, item]);

  const addLink = () => {
    setMessage(null);
    const url = safeUrl(address);
    if (!url) {
      setMessage("That doesn't look like a web address. Use a link that starts with http or https, or a plain domain like example.com.");
      return;
    }
    add({ id: crypto.randomUUID(), kind: "link", url, title: title.trim() || hostOf(url), note: note.trim(), createdAt: Date.now() });
    setAddress("");
    setTitle("");
    setNote("");
  };

  const addImages = async (files: File[]) => {
    setMessage(null);
    for (const f of files) {
      const isVideo = allowVideo && f.type.startsWith("video/");
      if (!isVideo && !f.type.startsWith("image/")) {
        setMessage(refusal);
        continue;
      }
      if (isVideo ? f.size > MAX_VIDEO_BYTES : f.size > MAX_IMAGE_BYTES) {
        setMessage(isVideo ? "That recording is over 500 MB." : "That image is over 15 MB.");
        continue;
      }
      const id = crypto.randomUUID();
      try {
        await putFile(journalId, `${slotPrefix}/${id}`, f);
      } catch (e) {
        setMessage(e instanceof Error ? e.message : "Couldn't save that image.");
        continue;
      }
      add({ id, kind: isVideo ? "video" : "image", title: f.name.replace(/\.[^.]+$/, "") || (isVideo ? "recording" : "image"), note: "", createdAt: Date.now() });
    }
  };

  const remove = async (item: TasteItem) => {
    if (item.kind !== "link") await deleteFile(journalId, `${slotPrefix}/${item.id}`);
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
        if (e.dataTransfer.files.length) {
          e.preventDefault();
          e.stopPropagation();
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
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}>{allowVideo ? "Add images or recordings" : "Add images"}</button>
        </div>
      </form>
      <input
        ref={fileRef}
        type="file"
        accept={allowVideo ? "image/*,video/*" : "image/*"}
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
          {items.map((t) => (
            <li key={t.id} className="taste-card">
              {t.kind !== "link" ? (
                urls.get(t.id) ? (
                  t.kind === "video" ? (
                    <video src={urls.get(t.id)} controls aria-label={t.title} />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={urls.get(t.id)} alt={t.title} />
                  )
                ) : (
                  <div className="taste-missing muted">File missing</div>
                )
              ) : safeUrl(t.url ?? "") ? (
                <a href={safeUrl(t.url ?? "")!} target="_blank" rel="noopener noreferrer">{t.title}</a>
              ) : (
                // A link from an imported backup that isn't a web address: show the words, never make it clickable.
                <span>{t.title}</span>
              )}
              {t.kind === "link" && safeUrl(t.url ?? "") && <span className="muted taste-host">{hostOf(t.url ?? "")}</span>}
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
          ))}
        </ul>
      )}
    </div>
  );
}

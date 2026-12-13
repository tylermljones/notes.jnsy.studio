"use client";

import { useEffect, useRef, useState } from "react";
import { MAX_IMAGE_BYTES, safeUrl, type TasteItem } from "@/lib/journal";
import { deleteFile, getFile, putFile } from "@/lib/journalDb";
import type { StageProps } from "./stage";

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/** The mood board: links and images that show the taste of the project. */
export function TasteStage({ journal, update }: StageProps) {
  const [address, setAddress] = useState("");
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [urls, setUrls] = useState<Map<string, string>>(new Map());
  const fileRef = useRef<HTMLInputElement>(null);
  const created = useRef<string[]>([]);

  // Show each stored image through a temporary address, and let go of it when it's no longer needed.
  const imageIds = journal.taste.filter((t) => t.kind === "image").map((t) => t.id).join(",");
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next = new Map<string, string>();
      for (const id of imageIds ? imageIds.split(",") : []) {
        const blob = await getFile(journal.id, `taste/${id}`);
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
  }, [journal.id, imageIds]);
  useEffect(() => () => created.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const add = (item: TasteItem) => update((j) => ({ ...j, lastStage: "taste", taste: [...j.taste, item] }));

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
      if (!f.type.startsWith("image/")) {
        setMessage("Only images and links go on the mood board.");
        continue;
      }
      if (f.size > MAX_IMAGE_BYTES) {
        setMessage("That image is over 15 MB.");
        continue;
      }
      const id = crypto.randomUUID();
      try {
        await putFile(journal.id, `taste/${id}`, f);
      } catch (e) {
        setMessage(e instanceof Error ? e.message : "Couldn't save that image.");
        continue;
      }
      add({ id, kind: "image", title: f.name.replace(/\.[^.]+$/, "") || "image", note: "", createdAt: Date.now() });
    }
  };

  const remove = async (item: TasteItem) => {
    if (item.kind === "image") await deleteFile(journal.id, `taste/${item.id}`);
    update((j) => ({ ...j, taste: j.taste.filter((t) => t.id !== item.id) }));
  };
  const edit = (id: string, patch: Partial<TasteItem>) =>
    update((j) => ({ ...j, taste: j.taste.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));

  return (
    <div
      className="stage-body"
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
      <p className="muted">Collect what the finished thing should feel like. Paste a link, or drop, paste or pick images.</p>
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
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}>Add images</button>
        </div>
      </form>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        data-testid="taste-file-input"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          void addImages(files);
        }}
      />
      {message && <p className="error" role="alert">{message}</p>}

      {journal.taste.length > 0 && (
        <ul className="taste-grid">
          {journal.taste.map((t) => (
            <li key={t.id} className="taste-card">
              {t.kind === "image" ? (
                urls.get(t.id) ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={urls.get(t.id)} alt={t.title} />
                ) : (
                  <div className="taste-missing muted">Image missing</div>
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

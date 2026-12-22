// The journal library as one text-only document, for syncing between devices.
//
// Files never go in: a file with metadata only is marked `fileElsewhere`, so the other device can show
// that it exists without pretending it has the bytes. Pure (no browser APIs), so it runs in Node tests.

import type { Asset, FileRef, Journal, Sketch, TasteItem } from "./journal.ts";
import { itemHasFile } from "./journal.ts";
import type { Group } from "./journalGroups.ts";

export const LIBRARY_FORMAT = "journal-library";
export const LIBRARY_VERSION = 1;

export type LibraryDoc = {
  format: typeof LIBRARY_FORMAT;
  version: typeof LIBRARY_VERSION;
  journals: Record<string, Journal>;
  groups: Record<string, Group>;
};

/** Safe to show to the person. */
export class LibraryError extends Error {}

export const emptyLibrary = (): LibraryDoc => ({ format: LIBRARY_FORMAT, version: LIBRARY_VERSION, journals: {}, groups: {} });

// sessionId points at audio in this device's own database, so it means nothing anywhere else.
const fileRef = (f: FileRef | null): FileRef | null => {
  if (!f) return null;
  const { sessionId: _sessionId, ...rest } = f;
  return { ...rest, fileElsewhere: true };
};

const taste = (t: TasteItem): TasteItem => {
  const copy = structuredClone(t);
  if (itemHasFile(t)) copy.fileElsewhere = true;
  return copy;
};

const asset = (a: Asset): Asset => {
  const copy = structuredClone(a);
  if (a.hasFile) copy.fileElsewhere = true;
  return copy;
};

const sketch = (k: Sketch): Sketch => ({ ...structuredClone(k), layers: k.layers.map((l) => ({ ...structuredClone(l), fileElsewhere: true as const })) });

export function toLibrary(journals: Journal[], groups: Group[]): LibraryDoc {
  const doc = emptyLibrary();
  for (const j of journals) {
    const copy = structuredClone(j);
    doc.journals[j.id] = {
      ...copy,
      taste: j.taste.map(taste),
      assets: j.assets.map(asset),
      draft: fileRef(j.draft),
      final: fileRef(j.final),
      ...(j.releaseItems ? { releaseItems: j.releaseItems.map(taste) } : {}),
      ...(j.sketches ? { sketches: j.sketches.map(sketch) } : {}),
    };
  }
  for (const g of groups) doc.groups[g.id] = structuredClone(g);
  return doc;
}

export function fromLibrary(doc: LibraryDoc): { journals: Journal[]; groups: Group[] } {
  const copy = structuredClone(doc);
  return { journals: Object.values(copy.journals), groups: Object.values(copy.groups) };
}

export function parseLibrary(text: string): LibraryDoc {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new LibraryError("That isn't a journal library.");
  }
  const d = data as Partial<LibraryDoc> | null;
  if (!d || typeof d !== "object" || d.format !== LIBRARY_FORMAT || typeof d.version !== "number") {
    throw new LibraryError("That isn't a journal library.");
  }
  if (d.version > LIBRARY_VERSION) throw new LibraryError("This library was made by a newer version of the app. Update the app and try again.");
  const plain = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
  if (!plain(d.journals) || !plain(d.groups)) throw new LibraryError("That journal library is damaged.");
  return d as LibraryDoc;
}

export const serializeLibrary = (doc: LibraryDoc): string => JSON.stringify(doc);

// The merged copy marks every file as living elsewhere. Where this device does hold the file, keep it that way.
const keepItem = (m: TasteItem, local: TasteItem[] | undefined): TasteItem => {
  const l = local?.find((x) => x.id === m.id);
  // Knowing the item isn't enough: its file (or link picture) may have been added on the other device since.
  if (!m.fileElsewhere || !l || l.fileElsewhere || !itemHasFile(l)) return m;
  const { fileElsewhere: _gone, ...rest } = m;
  return rest;
};
const keepAsset = (m: Asset, local: Asset[] | undefined): Asset => {
  const l = local?.find((x) => x.id === m.id);
  // A different name means the other device attached its own file to the same asset.
  if (!m.fileElsewhere || !l || l.fileElsewhere || !l.hasFile || l.fileName !== m.fileName) return m;
  const { fileElsewhere: _gone, ...rest } = m;
  return rest;
};
// A layer's audio is only ever in this device's database, so a local layer without the flag holds its bytes.
const keepSketch = (m: Sketch, local: Sketch[] | undefined): Sketch => {
  const l = local?.find((x) => x.id === m.id);
  if (!l) return m;
  return {
    ...m,
    layers: m.layers.map((layer) => {
      const ll = l.layers.find((x) => x.id === layer.id);
      if (!layer.fileElsewhere || !ll || ll.fileElsewhere) return layer;
      const { fileElsewhere: _gone, ...rest } = layer;
      return rest;
    }),
  };
};
// Same name, size and date means the same file; a different one means the other device replaced it.
const keepRef = (m: FileRef | null, l: FileRef | null | undefined): FileRef | null =>
  m && l && !l.fileElsewhere && l.name === m.name && l.size === m.size && l.addedAt === m.addedAt ? l : m;

export function resolve(m: Journal, l: Journal | undefined): Journal {
  if (!l) return m;
  return {
    ...m,
    taste: m.taste.map((t) => keepItem(t, l.taste)),
    assets: m.assets.map((a) => keepAsset(a, l.assets)),
    draft: keepRef(m.draft, l.draft),
    final: keepRef(m.final, l.final),
    ...(m.releaseItems ? { releaseItems: m.releaseItems.map((t) => keepItem(t, l.releaseItems)) } : {}),
    ...(m.sketches ? { sketches: m.sketches.map((k) => keepSketch(k, l.sketches)) } : {}),
  };
}

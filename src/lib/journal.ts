import { AUDIO_ACCEPT } from "./stems.ts";

export type JournalType = "music" | "software" | "visual" | "other";

export const JOURNAL_TYPES: { id: JournalType; label: string; blurb: string }[] = [
  { id: "music", label: "Music", blurb: "Songs and sound. Gets waveform notes in the audit." },
  { id: "software", label: "Software", blurb: "Apps, tools and sites." },
  { id: "visual", label: "Visual", blurb: "Design, illustration, photo, film." },
  { id: "other", label: "Something else", blurb: "Anything that moves from idea to release." },
];

export type StageId = "brief" | "taste" | "assets" | "draft" | "audit" | "tighten" | "release";

/** The default order. Brief sits after the gathering, so there is something to react to before writing it. */
export const STAGES: { id: StageId; label: string }[] = [
  { id: "taste", label: "Moodboard" },
  { id: "assets", label: "Asset creation" },
  { id: "brief", label: "Brief" },
  { id: "draft", label: "Assemble draft" },
  { id: "audit", label: "Critical audit" },
  { id: "tighten", label: "Tighten up" },
  { id: "release", label: "Release and reflect" },
];

/** The sections in a saved order. Anything unknown or repeated is dropped, and anything missing goes back in its default place. */
export function orderStages(saved: unknown): typeof STAGES {
  const ids: unknown[] = Array.isArray(saved) ? saved : [];
  const out = [...new Set(ids)].flatMap((id) => STAGES.filter((s) => s.id === id));
  STAGES.forEach((s, i) => {
    if (!out.includes(s)) out.splice(i, 0, s);
  });
  return out;
}

/** Headings are numbered by position. Brief has no number. */
export function stageTitles(stages: typeof STAGES): { id: StageId; label: string; title: string }[] {
  let step = 0;
  return stages.map((s) => ({ ...s, title: s.id === "brief" ? s.label : `${++step} ${s.label}` }));
}

/** A stored file. `sessionId` is the audio session (a `Project` id), music drafts only. `fileElsewhere` means the file lives on another device. */
export type FileRef = { name: string; size: number; type: string; addedAt: number; sessionId?: string; fileElsewhere?: true };

/** What we learned about a link when it was added. The picture itself is stored as a file in the same slot as an image. */
export type LinkPreview = { site?: string; hasImage?: boolean; /** Pinterest boards: how many pins. */ pins?: number; /** A Bandcamp player address; checked again before it is shown. */ bandcamp?: string };

export type TasteItem = {
  id: string;
  kind: "link" | "image" | "video" | "audio" | "pdf";
  title: string;
  note: string;
  url?: string;
  preview?: LinkPreview;
  createdAt: number;
  /** Set when this came from another device's library and the file didn't come with it. */
  fileElsewhere?: true;
};

/** Whether an item has a stored file: its own file, or a link's preview picture. */
export const itemHasFile = (t: TasteItem) => t.kind !== "link" || !!t.preview?.hasImage;

export type Asset = { id: string; name: string; kind: string; why: string; hasFile: boolean; fileName?: string; createdAt: number; fileElsewhere?: true };

/** One recorded take in a voice sketch. Its audio is a mono WAV in the `files` store at `sketchSlot(sketchId, id)`, exactly one loop long. */
export type SketchLayer = {
  id: string;
  name: string;
  volumeDb: number;
  muted: boolean;
  soloed: boolean;
  createdAt: number;
  /** Set when this came from another device's library and the audio didn't come with it. */
  fileElsewhere?: true;
};

/** A loop made of stacked voice layers. Its length is bars x BPM; `click` only decides whether you hear the beat. `loopSeconds` is a legacy override. */
export type Sketch = {
  id: string;
  name: string;
  bpm: number;
  bars: number;
  click: boolean;
  /** Free text about the part: which section it is for, what it should feel like. */
  notes?: string;
  loopSeconds?: number;
  layers: SketchLayer[];
  createdAt: number;
};

export type AuditNote = { id: string; text: string; resolved: boolean; createdAt: number };

export type Journal = {
  id: string;
  name: string;
  type: JournalType;
  createdAt: number;
  updatedAt: number;
  /** The section last edited. */
  lastStage: StageId;
  brief: { inspiration: string; idea: string; wants: string };
  taste: TasteItem[];
  assets: Asset[];
  draft: FileRef | null;
  /** Plain audit notes, used when the type has no waveform audit. */
  auditNotes: AuditNote[];
  tighten: string;
  final: FileRef | null;
  /** Screenshots, screen recordings and links showing the finished thing. Older journals don't have it. */
  releaseItems?: TasteItem[];
  reflection: string;
  /** The project group it sits in on the start screen. Missing or null means Ungrouped. */
  groupId?: string | null;
  /** Voice sketches (music journals). Older journals don't have it. */
  sketches?: Sketch[];
  /** Hand-picked place in its list on the start screen, lowest first. Older journals don't have it. */
  order?: number;
};

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 200 * 1024 * 1024;
export const MAX_PDF_BYTES = 50 * 1024 * 1024;

export function newJournal(name: string, type: JournalType, now = Date.now()): Journal {
  return {
    id: crypto.randomUUID(),
    name,
    type,
    createdAt: now,
    updatedAt: now,
    lastStage: "taste",
    brief: { inspiration: "", idea: "", wants: "" },
    taste: [],
    assets: [],
    draft: null,
    auditNotes: [],
    tighten: "",
    final: null,
    releaseItems: [],
    reflection: "",
  };
}

export function toolsFor(type: JournalType): { waveformAudit: boolean; draftAccept: string; draftLabel: string } {
  return type === "music"
    ? { waveformAudit: true, draftAccept: AUDIO_ACCEPT, draftLabel: "Drop your first audio draft" }
    : { waveformAudit: false, draftAccept: "", draftLabel: "Drop your first draft" };
}

/** What the Tighten up box is called, and what it asks for, for each type of project. */
export function tightenCopy(type: JournalType): { label: string; hint: string } {
  switch (type) {
    case "music":
      return { label: "Mixdown notes and changes", hint: "What you will change after the audit: mixdown moves, arrangement edits, parts to re-record." };
    case "software":
      return { label: "Code changes and fixes", hint: "What you will change after the audit: bugs to fix, code to clean up, features to cut or finish." };
    case "visual":
      return { label: "Design redirection", hint: "What you will change after the audit: layout, colour, type, and what to cut." };
    default:
      return { label: "What to change", hint: "What you will change after the audit, in the order you will do it." };
  }
}

/** An http(s) link, or null. Bare domains get https://. Never lets javascript:, data: and friends through. */
export function safeUrl(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  const parse = (s: string) => {
    try {
      const u = new URL(s);
      return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
    } catch {
      return null;
    }
  };
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/\s]+:\d+/.test(text)) return parse(text);
  return /\s/.test(text) || !text.includes(".") ? null : parse(`https://${text}`);
}

export const fileKey = (journalId: string, slot: string) => `${journalId}/${slot}`;

/** Where a layer's audio lives in the `files` store (used with `fileKey` / `putFile`). */
export const sketchSlot = (sketchId: string, layerId: string) => `sketch/${sketchId}/${layerId}`;

/** `like` is the previous section: a song keeps one tempo, so a new card starts from the last card's BPM and click. */
export function newSketch(name: string, now = Date.now(), like?: Pick<Sketch, "bpm" | "click">): Sketch {
  return { id: crypto.randomUUID(), name, bpm: like?.bpm ?? 90, bars: 4, click: like?.click ?? true, layers: [], createdAt: now };
}

export function newLayer(name: string, now = Date.now()): SketchLayer {
  return { id: crypto.randomUUID(), name, volumeDb: 0, muted: false, soloed: false, createdAt: now };
}

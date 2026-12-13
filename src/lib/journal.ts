export type JournalType = "music" | "software" | "visual" | "other";

export const JOURNAL_TYPES: { id: JournalType; label: string; blurb: string }[] = [
  { id: "music", label: "Music", blurb: "Songs and sound. Gets waveform notes in the audit." },
  { id: "software", label: "Software", blurb: "Apps, tools and sites." },
  { id: "visual", label: "Visual", blurb: "Design, illustration, photo, film." },
  { id: "other", label: "Something else", blurb: "Anything that moves from idea to release." },
];

export type StageId = "brief" | "taste" | "assets" | "draft" | "audit" | "tighten" | "release";

/** Brief is step 0, then 1 to 6. */
export const STAGES: { id: StageId; label: string; step: number }[] = [
  { id: "brief", label: "Brief", step: 0 },
  { id: "taste", label: "Taste shopping", step: 1 },
  { id: "assets", label: "Asset creation", step: 2 },
  { id: "draft", label: "Assemble draft", step: 3 },
  { id: "audit", label: "Critical audit", step: 4 },
  { id: "tighten", label: "Tighten up", step: 5 },
  { id: "release", label: "Release and reflect", step: 6 },
];

/** A stored file. `sessionId` is the audio session (a `Project` id), music drafts only. */
export type FileRef = { name: string; size: number; type: string; addedAt: number; sessionId?: string };

export type TasteItem = {
  id: string;
  kind: "link" | "image";
  title: string;
  note: string;
  url?: string;
  createdAt: number;
};

export type Asset = { id: string; name: string; kind: string; why: string; hasFile: boolean; fileName?: string; createdAt: number };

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
  reflection: string;
};

export const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

export function newJournal(name: string, type: JournalType, now = Date.now()): Journal {
  return {
    id: crypto.randomUUID(),
    name,
    type,
    createdAt: now,
    updatedAt: now,
    lastStage: "brief",
    brief: { inspiration: "", idea: "", wants: "" },
    taste: [],
    assets: [],
    draft: null,
    auditNotes: [],
    tighten: "",
    final: null,
    reflection: "",
  };
}

export function toolsFor(type: JournalType): { waveformAudit: boolean; draftAccept: string; draftLabel: string } {
  return type === "music"
    ? { waveformAudit: true, draftAccept: "audio/*,.wav,.aif,.aiff,.flac,.mp3,.m4a,.ogg,.opus", draftLabel: "Drop your first audio draft" }
    : { waveformAudit: false, draftAccept: "", draftLabel: "Drop your first draft" };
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

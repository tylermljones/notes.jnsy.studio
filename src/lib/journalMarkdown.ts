import { JOURNAL_TYPES, newJournal, safeUrl, tightenCopy, type Asset, type AuditNote, type Journal, type JournalType, type Sketch, type TasteItem } from "./journal.ts";

/** Stops an accidental huge drop. Text journals are tiny. */
export const MARKDOWN_MAX_BYTES = 1024 * 1024;

/** Something in the file we couldn't use. `line` counts from 1 in the original file. */
export type MarkdownProblem = { line: number; text: string; reason: string };

type Target =
  | "brief.inspiration"
  | "brief.idea"
  | "brief.wants"
  | "brief.none"
  | "taste"
  | "assets"
  | "draft"
  | "audit"
  | "tighten"
  | "release.links"
  | "release.reflection"
  | "release.none"
  | "unknown";

const FREE_TEXT: Target[] = ["brief.inspiration", "brief.idea", "brief.wants", "tighten", "release.reflection"];
const LIST: Target[] = ["taste", "assets", "audit", "release.links"];

/** Lower case, no leading number, "&" read as "and", so `## 1. Release & reflect` still matches. */
const squash = (s: string) =>
  s
    .toLowerCase()
    .replace(/^\s*\d+[.)]?\s*/, "")
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "");

const SECTION_NAMES = new Map<string, Target>([
  ["brief", "brief.none"],
  ["moodboard", "taste"],
  // The section's old name, so files written before the rename still import.
  ["tasteshopping", "taste"],
  ["assetcreation", "assets"],
  ["assembledraft", "draft"],
  ["criticalaudit", "audit"],
  ["tightenup", "tighten"],
  ["releaseandreflect", "release.none"],
]);
// The Tighten up box has a different title for each type of project. Any of them lands in the same place.
for (const t of JOURNAL_TYPES) SECTION_NAMES.set(squash(tightenCopy(t.id).label), "tighten");

const SUB_NAMES = new Map<string, Target>([
  ["inspiration", "brief.inspiration"],
  ["idea", "brief.idea"],
  ["overallidea", "brief.idea"],
  ["whatiwant", "brief.wants"],
  ["whatiwanted", "brief.wants"],
  ["wants", "brief.wants"],
  ["links", "release.links"],
  ["reflection", "release.reflection"],
]);

const unquote = (v: string) => v.trim().replace(/^(["'])(.*)\1$/, "$2");

/** `[title](url) - note`, or a bare `url - note`. Null when the line isn't link-shaped or the address isn't http(s). */
function parseLink(item: string): { title: string; url: string; note: string } | null {
  const md = /^\[([^\]]*)\]\((\S+?)\)(?=\s|$)\s*(.*)$/.exec(item);
  const raw = md ? md[2] : (/^(\S+)/.exec(item)?.[1] ?? "");
  const rest = md ? md[3] : item.slice(raw.length);
  const url = safeUrl(raw);
  if (!url) return null;
  return { title: (md?.[1] ?? "").trim() || raw, url, note: rest.trim().replace(/^[-–]\s*/, "").trim() };
}

const linkItem = (l: { title: string; url: string; note: string }, now: number): TasteItem => ({
  id: crypto.randomUUID(),
  kind: "link",
  title: l.title,
  note: l.note,
  url: l.url,
  createdAt: now,
});

/**
 * Read a journal written in the Markdown format (see docs/superpowers/specs/2026-12-15-markdown-journal-design.md).
 * It always builds a fresh journal and reports what it couldn't place rather than dropping it quietly.
 */
export function parseJournalMarkdown(text: string, now = Date.now()): { journal: Journal; problems: MarkdownProblem[] } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const problems: MarkdownProblem[] = [];
  const problem = (n: number, reason: string) => problems.push({ line: n, text: lines[n - 1]?.trim() ?? "", reason });

  let name = "Imported journal";
  let type: JournalType = "other";
  let at = 0;
  if (lines[0]?.trim() === "---") {
    const close = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
    if (close > 0) {
      for (let i = 1; i < close; i++) {
        const kv = /^([A-Za-z]+)\s*:\s*(.*)$/.exec(lines[i]);
        if (!lines[i].trim()) continue;
        const key = kv?.[1].toLowerCase();
        const value = kv ? unquote(kv[2]) : "";
        if (key === "journal") name = value || name;
        else if (key === "type") {
          const found = JOURNAL_TYPES.find((t) => t.id === value.toLowerCase());
          if (found) type = found.id;
          else problem(i + 1, `Unknown type "${value}", so it was set to other. Use music, software, visual or other.`);
        } else problem(i + 1, "Unknown front matter. Only journal and type are used.");
      }
      at = close + 1;
    }
  }

  const free = new Map<Target, string[]>();
  const items = new Map<Target, { n: number; text: string }[]>();
  let target: Target | null = null;
  let inFence = false;

  for (let i = at; i < lines.length; i++) {
    const line = lines[i];
    const n = i + 1;
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    else if (!inFence) {
      const section = /^##\s+(.+?)\s*#*$/.exec(line);
      if (section) {
        target = SECTION_NAMES.get(squash(section[1])) ?? "unknown";
        if (target === "unknown") problem(n, "Not a section this journal has, so everything under it was skipped.");
        continue;
      }
      const sub = /^###\s+(.+?)\s*#*$/.exec(line);
      if (sub && (target?.startsWith("brief.") || target?.startsWith("release."))) {
        const family = target.split(".")[0];
        const next = SUB_NAMES.get(squash(sub[1]));
        if (next?.startsWith(family)) target = next;
        else {
          target = "unknown";
          problem(n, `Not a heading ${family === "brief" ? "Brief" : "Release and reflect"} has, so everything under it was skipped.`);
        }
        continue;
      }
      if (/^#\s+/.test(line)) {
        problem(n, "Top-level headings aren't used. Put the journal name in the front matter.");
        continue;
      }
    }

    if (target === "unknown") continue;
    if (!line.trim() && !FREE_TEXT.includes(target as Target)) continue;
    if (target === null) problem(n, "This sits outside any section, so it was skipped.");
    else if (target === "draft") problem(n, "Files can't come from Markdown. Add the draft in the app.");
    else if (target === "brief.none" || target === "release.none") {
      if (line.trim()) problem(n, "Put this under a ### heading so it has somewhere to go.");
    } else if (FREE_TEXT.includes(target)) free.set(target, [...(free.get(target) ?? []), line]);
    else items.set(target, [...(items.get(target) ?? []), { n, text: line }]);
  }

  const journal: Journal = { ...newJournal(name, type, now), releaseItems: [] };
  const written = (t: Target) => (free.get(t) ?? []).join("\n").trim();
  journal.brief = { inspiration: written("brief.inspiration"), idea: written("brief.idea"), wants: written("brief.wants") };
  journal.tighten = written("tighten");
  journal.reflection = written("release.reflection");

  for (const target of LIST) {
    for (const { n, text } of items.get(target) ?? []) {
      const bullet = /^\s*[-*+]\s+(.*)$/.exec(text);
      if (!bullet) {
        problem(n, "Expected a list item starting with - so this was skipped.");
        continue;
      }
      const item = bullet[1].trim();
      if (target === "taste" || target === "release.links") {
        const link = parseLink(item);
        if (!link) problem(n, "Needs an http or https link, like - [Title](https://example.com) - note.");
        else (target === "taste" ? journal.taste : journal.releaseItems!).push(linkItem(link, now));
      } else if (target === "assets") {
        const m = /^(.*?)(?:\s*\(([^)]*)\))?\s*(?::\s*(.*))?$/.exec(item);
        const assetName = m?.[1].trim() ?? "";
        if (!assetName) problem(n, "An asset needs a name, like - Bass line (synth): why it's there.");
        else {
          const asset: Asset = { id: crypto.randomUUID(), name: assetName, kind: m?.[2]?.trim() || "other", why: m?.[3]?.trim() ?? "", hasFile: false, createdAt: now };
          journal.assets.push(asset);
        }
      } else {
        const m = /^\[( |x|X)\]\s*(.*)$/.exec(item);
        const noteText = (m ? m[2] : item).trim();
        if (!noteText) problem(n, "This note is empty, so it was skipped.");
        else {
          const note: AuditNote = { id: crypto.randomUUID(), text: noteText, resolved: !!m && m[1] !== " ", createdAt: now };
          journal.auditNotes.push(note);
        }
      }
    }
  }
  return { journal, problems };
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const linkLine = (t: TasteItem) => {
  const title = oneLine(t.title).replace(/[[\]]/g, "") || t.url!;
  const note = oneLine(t.note);
  return `- [${title}](${t.url})${note ? ` - ${note}` : ""}`;
};
const links = (items: TasteItem[] | undefined) => (items ?? []).filter((t) => t.kind === "link" && t.url).map(linkLine);

/** A journal's text as Markdown, in the format `parseJournalMarkdown` reads. Files and pictures stay in the app. */
export function journalToMarkdown(journal: Journal): string {
  const out: string[] = ["---", `journal: ${oneLine(journal.name)}`, `type: ${journal.type}`, "---"];
  const section = (heading: string, body: string[]) => {
    if (body.length) out.push("", heading, ...body);
  };
  const text = (heading: string, value: string) => value.trim() && [heading, value.trim()];

  const brief = [text("### Inspiration", journal.brief.inspiration), text("### Idea", journal.brief.idea), text("### What I want", journal.brief.wants)].flatMap((b) => b || []);
  section("## Brief", brief);
  section("## Moodboard", links(journal.taste));
  // Written like an asset so the existing import reads it back without a problem. The audio never travels in Markdown.
  const sketchLine = (k: Sketch) =>
    `- Voice sketch ${oneLine(k.name)} (${k.bpm} BPM, ${k.bars} bars${k.click ? "" : ", no click"})${k.layers.length ? `: ${k.layers.map((l) => oneLine(l.name)).join(", ")}` : ""}`;
  section(
    "## Asset creation",
    [...journal.assets.map((a) => `- ${oneLine(a.name)}${a.kind && a.kind !== "other" ? ` (${oneLine(a.kind)})` : ""}${a.why.trim() ? `: ${oneLine(a.why)}` : ""}`), ...(journal.sketches ?? []).map(sketchLine)],
  );
  section("## Critical audit", journal.auditNotes.map((n) => `- [${n.resolved ? "x" : " "}] ${oneLine(n.text)}`));
  section("## Tighten up", journal.tighten.trim() ? [journal.tighten.trim()] : []);
  const release = [...(links(journal.releaseItems).length ? ["### Links", ...links(journal.releaseItems)] : []), ...(text("### Reflection", journal.reflection) || [])];
  section("## Release and reflect", release);
  return out.join("\n") + "\n";
}

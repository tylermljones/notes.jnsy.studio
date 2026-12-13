# Creative Process Journal Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn Stem Notes into a browser-saved creative process journal (Brief, then six stages), keeping single-file waveform notes as the music audit and the reference A/B as the Release toggle.

**Architecture:** A new `Journal` record (new IndexedDB store, DB v3) holds the written and list content of each stage; binary files live in a new `files` store. For music, the draft upload is imported as a one-stem audio `Project` (existing code), so the existing Editor becomes the audit and the existing reference slot becomes the Final version. Stem lanes, mute/solo and folder import are removed. Live links, `.stemnotes`, share menu and the plugin keep working untouched.

**Tech Stack:** Next.js 16 (client components), React 19, `idb`, Web Audio engine in `src/lib/engine.ts`, `node --test` unit tests with `fake-indexeddb`, Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-13-creative-process-journal-design.md`

## Global Constraints

- Plain NZ English UI copy, no em-dashes anywhere (code comments and docs included).
- No accounts, no server storage of journals, audio or images; nothing new leaves the browser.
- `.stemnotes` format version 1, `src/lib/exchange.ts`, `src/lib/live*.ts` and `src/lib/plugin.ts` are not changed (the Stem Notes Inbox plugin depends on them).
- Existing saved audio sessions (DB v2 `projects` and `audio` stores) must survive the upgrade and still open.
- A journal is ONE scrolling page: every stage is a section on that page, in order, so the whole project is visible together. The left rail is a sticky jump menu that scrolls to a section; it is not separate pages.
- Section headings read: Brief, then 1 Taste shopping, 2 Asset creation, 3 Assemble draft, 4 Critical audit, 5 Tighten up, 6 Release and reflect.
- Project types: music, software, visual, other. Only music gets the waveform audit. Changing type never deletes data.
- Replacing a draft or final asks for confirmation first.
- Run `npm test` and `npm run build` before each commit that touches `src/`; e2e with `npm run test:e2e`.
- Commit on branch `claude/brave-lovelace-8biob8`. Do not push to `main`; do not open a pull request unless Tyler asks.

## Review Focus

- Link items with `javascript:` or other non-web schemes: must be refused, never rendered as a clickable link.
- Browser storage full while saving a file: show a plain-English message, keep the previous state, leave no half-saved record.
- Old v2 database with sessions upgrades to v3 with every session intact and openable.
- Importing a corrupt, truncated or wrong-format backup file: clear error, nothing saved.
- A long page with a big embedded waveform and image grid stays responsive, and only one audio player plays at once.
- Opening a journal whose audio the browser evicted: the written stages still open; the audit says the audio is missing and offers to re-upload.
- Legacy multi-stem sessions still open and play as the summed mix, notes keep their stem names.
- Dropping a non-image on the mood board, or an image over the size limit: refused with a reason.

---

### Task 1: Journal model and stage rules

**Files:**
- Create: `src/lib/journal.ts`
- Test: `tests/journal.test.ts`

**Interfaces:**
- Produces:
  - `type JournalType = "music" | "software" | "visual" | "other"`
  - `const JOURNAL_TYPES: { id: JournalType; label: string; blurb: string }[]`
  - `type StageId = "brief" | "taste" | "assets" | "draft" | "audit" | "tighten" | "release"`
  - `const STAGES: { id: StageId; label: string; step: number }[]` (brief is step 0)
  - `type FileRef = { name: string; size: number; type: string; addedAt: number; sessionId?: string }` (`sessionId` is the audio `Project` id, music only)
  - `type TasteItem = { id: string; kind: "link" | "image"; title: string; note: string; url?: string; createdAt: number }`
  - `type Asset = { id: string; name: string; kind: string; why: string; hasFile: boolean; createdAt: number }`
  - `type AuditNote = { id: string; text: string; resolved: boolean; createdAt: number }`
  - `type Journal = { id; name; type: JournalType; createdAt; updatedAt; lastStage: StageId; brief: { inspiration: string; idea: string; wants: string }; taste: TasteItem[]; assets: Asset[]; draft: FileRef | null; auditNotes: AuditNote[]; tighten: string; final: FileRef | null; reflection: string }`
  - `newJournal(name: string, type: JournalType, now?: number): Journal`
  - `toolsFor(type: JournalType): { waveformAudit: boolean; draftAccept: string; draftLabel: string }`
  - `safeUrl(input: string): string | null` (returns an `http(s)` URL string, adding `https://` to bare domains; null for anything else)
  - `fileKey(journalId: string, slot: string): string` (`${journalId}/${slot}`; slots: `draft`, `final`, `taste/<id>`, `asset/<id>`)
  - `MAX_IMAGE_BYTES = 15 * 1024 * 1024`

- [ ] **Step 1: Write failing tests** in `tests/journal.test.ts` (`node:test`, import from `../src/lib/journal.ts`):
  - `newJournal("Song", "music")` has empty brief fields, empty lists, `draft === null`, `lastStage === "brief"`, a uuid id.
  - `STAGES.map(s => s.step)` equals `[0,1,2,3,4,5,6]` and labels match the Global Constraints rail.
  - `toolsFor("music").waveformAudit === true`; for `software`, `visual`, `other` it is `false`; `toolsFor("music").draftAccept` contains `audio/*`.
  - `safeUrl("example.com/x")` is `"https://example.com/x"`; `safeUrl("http://a.nz")` unchanged; `safeUrl("javascript:alert(1)")`, `safeUrl("data:text/html,x")`, `safeUrl("")`, `safeUrl("not a url")` are all `null`.
  - `fileKey("j1", "taste/a")` is `"j1/taste/a"`.
- [ ] **Step 2: Run** `npm test` and confirm the new file fails (module missing).
- [ ] **Step 3: Implement** `src/lib/journal.ts`. `safeUrl` parses with `new URL`, accepts only `http:`/`https:`, retries once with `https://` prefixed when there is no scheme and the text has no spaces.
- [ ] **Step 4: Run** `npm test`, expect PASS.
- [ ] **Step 5: Commit** `git add src/lib/journal.ts tests/journal.test.ts && git commit -m "Journal model and stage rules"` (with the attribution lines from the session).

### Task 2: Journal storage (DB v3)

**Files:**
- Modify: `src/lib/db.ts` (add `journals` and `files` stores, `DB_VERSION = 3`, export `getDb = db`)
- Create: `src/lib/journalDb.ts`
- Modify: `tests/db.test.ts` (version assertion at line ~79 becomes 3)
- Test: `tests/journalDb.test.ts`

**Interfaces:**
- Consumes: `Journal`, `fileKey` from Task 1; `deleteProject` from `db.ts`.
- Produces (all in `journalDb.ts`):
  - `type JournalSummary = { id: string; name: string; type: JournalType; updatedAt: number; lastStage: StageId; size: number }`
  - `saveJournal(j: Journal): Promise<void>`
  - `loadJournal(id: string): Promise<Journal | null>`
  - `listJournals(): Promise<JournalSummary[]>` (newest first; `size` is the sum of that journal's `files` blobs plus its audio session blobs)
  - `deleteJournal(id: string): Promise<void>` (removes its files and, if `draft.sessionId` is set, that audio session via `deleteProject`)
  - `putFile(journalId: string, slot: string, blob: Blob): Promise<void>`; `getFile(journalId, slot): Promise<Blob | null>`; `deleteFile(journalId, slot): Promise<void>`
  - `StorageFullError` (class). `putFile` and `saveJournal` rethrow a `QuotaExceededError` as this.

- [ ] **Step 1: Write failing tests** in `tests/journalDb.test.ts` (`import "fake-indexeddb/auto"`):
  - save then load round-trips a journal; `loadJournal("missing")` is null.
  - `listJournals` orders by `updatedAt` descending and sums file sizes.
  - `putFile`/`getFile` round-trip; `deleteJournal` removes the record and every `${id}/...` file but leaves another journal's files.
  - Upgrade: seed a v2 database with one session (copy the seeding pattern in `tests/db.test.ts`), open via `listJournals()`, then assert `listProjects()` still returns the session and `loadProject` still works.
- [ ] **Step 2: Run** `npm test`; expect failures.
- [ ] **Step 3: Implement.** In `db.ts` extend `StemNotesDB` with `journals: { key: string; value: Journal; indexes: { updatedAt: number } }` and `files: { key: string; value: Blob }`; in `upgrade` add `if (oldVersion < 3)` creating both stores (the existing `oldVersion === 1` migration check stays as is). Wrap writes so a `QuotaExceededError` DOMException becomes `StorageFullError`. Update the version assertion in `tests/db.test.ts`.
- [ ] **Step 4: Run** `npm test`; expect all PASS.
- [ ] **Step 5: Commit** "Journal storage and DB v3".

### Task 3: Extract the audio session loader

**Files:**
- Create: `src/lib/session.ts`
- Modify: `src/app/page.tsx` (`openProject` calls the new function)

**Interfaces:**
- Produces: `openAudioSession(id: string, engine: Engine, opts: { signal: AbortSignal; onProgress?: (p: ImportProgress) => void }): Promise<Project>`. Loads the project and audio, decodes stems, calls `engine.load(...)`, restores the reference with `engine.setReference(buffer, matchGainDb(...))` when present (a failed reference decode is ignored), returns the `Project`. Throws `Error("missing")` when `loadProject` returns null.

- [ ] **Step 1:** Move the body of `openProject` in `src/app/page.tsx` (load, `openStems`, `engine.load`, reference restore) into `openAudioSession`; `openProject` keeps its busy/error view handling and pending-notes merge.
- [ ] **Step 2:** `npm run build`, then `npm run test:e2e` (existing specs must still pass; this is a pure refactor).
- [ ] **Step 3: Commit** "Extract openAudioSession".

### Task 4: Remove stem-only UI

**Files:**
- Modify: `src/components/Timeline.tsx`, `src/components/Editor.tsx`, `src/app/page.tsx`, `src/lib/gatherFiles.ts` (folder gathering), `src/app/globals.css`
- Modify/delete: `tests/e2e/stems.spec.ts`, `tests/e2e/listening.spec.ts` (only where they touch stem UI)

**Interfaces:**
- Produces: `Editor` and `Timeline` render only the mix lane. Legacy multi-stem sessions play as the summed mix. Notes keep `stemId`; a note's label shows the stem name when the session has stems (so old notes still read correctly), but new notes always have `stemId: null`.

- [ ] **Step 1: Update tests first.** In `stems.spec.ts` replace the stem import/mute/solo test with `"a multi-stem session opens as one mix lane"` (import the four `STEMS` from `helpers.ts`; assert no element with `aria-label` matching mute or solo, assert the mix lane and play work). Keep the v1 migration test (`a Phase 1 (v1) project opens as a one-stem project with its notes`). Remove stem-only assertions from `listening.spec.ts`. Run `npm run test:e2e`; the new test fails.
- [ ] **Step 2: Implement.** Remove from `Timeline.tsx` the stem lanes, collapse toggle, per-stem mute/solo/volume/kind controls and their props; from `Editor.tsx` the `M`, `S`, `Shift+S`, `0`, `↑/↓` lane shortcuts, the stem filter, "solo on jump", the `Stems` stat and `updateStem*`/`toggleMute`/`toggleSolo`/`clearSolos`/`resetAll`; from `page.tsx` the "choose a folder" option and the `MAX_STEMS` multi-file error (a drop of several files now imports the first audio file only, with a visible message saying so). Keep `engine.load` taking all of a legacy session's stems. Delete CSS rules for removed controls.
- [ ] **Step 3: Run** `npm test`, `npm run build`, `npm run test:e2e`; all pass.
- [ ] **Step 4: Commit** "Remove stem lanes, mute/solo and folder import".

### Task 5: Journal shell, library, Brief and Tighten up

**Files:**
- Create: `src/components/Library.tsx` (extracted from `page.tsx`), `src/components/journal/JournalView.tsx`, `src/components/journal/StageRail.tsx`, `src/components/journal/BriefStage.tsx`, `src/components/journal/TightenStage.tsx`, `src/components/journal/useJournal.ts`, `src/components/journal/NotesField.tsx`
- Modify: `src/app/page.tsx` (becomes the router), `src/app/globals.css`, `src/app/layout.tsx` (title "Creative journal, jnsy", new description)
- Test: `tests/e2e/journal.spec.ts`

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces:
  - `useJournal(id: string): { journal: Journal | null; update: (fn: (j: Journal) => Journal) => void; saveError: string | null; missing: boolean }`. `update` sets state at once and saves after 400 ms idle, flushing on unmount and on `visibilitychange` hidden. Every update stamps `updatedAt`. A `StorageFullError` sets `saveError` to "Your browser has no room left. Export this journal or free some space."
  - `type StageProps = { journal: Journal; update: (fn: (j: Journal) => Journal) => void }` used by every stage component.
  - `NotesField({ label, hint, value, onChange }: {...})`: labelled textarea that auto-grows.
  - Library props: `onOpenJournal(id)`, `onOpenSession(id)`; it lists journals first, then old audio sessions under "Earlier audio sessions", keeps the pending share-link banner and a secondary single-audio-file drop ("Just add notes to an audio file") that uses the existing import flow.
  - `JournalView({ id, engine, onClose })`: header (back to library, editable name, type shown), a sticky `StageRail` of jump links (Brief, then 1 to 6, a dot when a section has content), and all seven sections stacked on one page, each with `id="stage-<id>"`. The rail highlights the section in view and `lastStage` records the one the visitor last edited. JournalView opens the audio session once (music with a draft) and passes it to both Audit and Release.

- [ ] **Step 1: Write the failing e2e test** `journal.spec.ts` > `"make a journal, fill the brief, and it survives a reload"`: open `/`, click "New journal", enter "Night drive", choose "Music", create; assert the seven section headings are on the one page in order and clicking a rail link scrolls its section into view; type into Inspiration, Idea and Wants; scroll to "5 Tighten up" on the same page, type; reload; assert all four texts persist and the journal appears in the library list. Add `"changing type keeps the brief"`: switch type to Software in Brief, assert the text remains and the Critical audit section no longer shows a waveform (see Task 9).
- [ ] **Step 2: Run** `npm run test:e2e -- journal.spec.ts`; expect FAIL.
- [ ] **Step 3: Implement** the components above. `page.tsx` keeps the `View` union and adds `{ kind: "journal"; id: string }`. The type picker lives at the top of `BriefStage` as "What are we working on today?" with the four `JOURNAL_TYPES` as radio cards. Sections for later tasks render a placeholder `<p>` until their task.
- [ ] **Step 4: Run** `npm run build` and `npm run test:e2e`; PASS.
- [ ] **Step 5: Commit** "Journal shell, Brief and Tighten up".

### Task 6: Taste shopping

**Files:**
- Create: `src/components/journal/TasteStage.tsx`
- Modify: `tests/e2e/journal.spec.ts`

**Interfaces:**
- Consumes: `StageProps`, `safeUrl`, `putFile`, `getFile`, `deleteFile`, `fileKey`, `MAX_IMAGE_BYTES`.
- Produces: `TasteStage({ journal, update })`. A grid of cards. Add a link (URL + optional title + note) or add images by drop, paste or file picker. Image blobs are stored at `fileKey(journal.id, "taste/" + item.id)`, shown through object URLs revoked on unmount. Each card can be edited (title, note) and deleted (deleting an image deletes its blob).

- [ ] **Step 1: Write failing e2e tests:** `"mood board takes a link and an image"` (add `example.com/ref` and assert a card links to `https://example.com/ref` with `rel="noopener noreferrer"` and `target="_blank"`; upload a small PNG via the file input and assert an `img` card with the alt text from its title; reload and assert both remain; delete one). `"mood board refuses unsafe links and non-images"` (enter `javascript:alert(1)`, assert an error message and no card; set the file input to a `.txt`, assert a message and no card).
- [ ] **Step 2: Run;** expect FAIL.
- [ ] **Step 3: Implement.** Reject images over `MAX_IMAGE_BYTES` with "That image is over 15 MB." and non-`image/*` with "Only images and links go on the mood board." Surface `StorageFullError` via the card area message.
- [ ] **Step 4: Run** build and e2e; PASS.
- [ ] **Step 5: Commit** "Taste shopping mood board".

### Task 7: Asset creation

**Files:**
- Create: `src/components/journal/AssetsStage.tsx`
- Modify: `tests/e2e/journal.spec.ts`

**Interfaces:**
- Consumes: Task 1 and 2 helpers.
- Produces: `AssetsStage({ journal, update })`. A list; each row has name, a kind text field with suggestions by type (music: "drums, bass, vocal, synth, sample"; software: "component, API, data, copy"; visual: "photo, illustration, type, texture"; other: free text), a required-feeling "Why it's here" textarea, an optional file attachment (`hasFile`, stored at `asset/<id>`), delete. Rows with an empty "why" show a gentle "Say why this earns its place" hint, not an error.

- [ ] **Step 1: Failing e2e** `"assets list keeps the reason for each item"`: add two assets with reasons, reload, both present with their reasons; attach a small file to one and assert its file name shows and survives reload; delete removes the blob (assert via `indexedDB` count in `page.evaluate` on the `files` store).
- [ ] **Step 2: Run;** FAIL. **Step 3: Implement.** **Step 4: Run** build and e2e; PASS.
- [ ] **Step 5: Commit** "Asset creation list".

### Task 8: Assemble draft (single upload slot)

**Files:**
- Create: `src/components/journal/DraftStage.tsx`, `src/lib/draft.ts`
- Modify: `tests/e2e/journal.spec.ts`

**Interfaces:**
- Consumes: `importStems`, `saveProject`, `Engine`, `toolsFor`, `putFile`, `deleteFile`, `deleteProject`.
- Produces in `src/lib/draft.ts`:
  - `addDraft(journal: Journal, file: File, engine: Engine, onProgress: (p: ImportProgress) => void, signal: AbortSignal): Promise<{ draft: FileRef }>`. For `music` it runs `importStems([file], ...)`, saves the resulting `Project` (one stem) with its audio, and returns a `FileRef` with `sessionId` set (audio is stored once, only inside that session). For other types it stores the blob at `fileKey(journal.id, "draft")`.
  - `removeDraft(journal: Journal): Promise<void>` (deletes the session via `deleteProject` or the file blob).
- `DraftStage`: one drop zone. Music accepts audio only and shows the import progress. Shows the file name, size and date once added, with "Replace" (confirm: "Replacing the draft also removes the audit notes on the old one.") and "Remove". Replacing clears `journal.auditNotes` and deletes the old session.

- [ ] **Step 1: Failing e2e** `"music draft imports a single audio file; a non-audio file is refused"` using `wav(...)` from `helpers.ts`: upload, assert file name shows, reload, still there. Software journal accepts any file. Replace flow: dismiss the confirm, assert unchanged; accept, assert new name.
- [ ] **Step 2: Run;** FAIL. **Step 3: Implement.** **Step 4: Run** build and e2e; PASS.
- [ ] **Step 5: Commit** "Assemble draft upload".

### Task 9: Critical audit

**Files:**
- Create: `src/components/journal/AuditStage.tsx`
- Modify: `src/components/Editor.tsx` (add an `embedded?: boolean` prop: hides the "← Library" back button and the session name input, keeps Share menu, notes, loop, zoom), `tests/e2e/journal.spec.ts`

**Interfaces:**
- Consumes: `openAudioSession` (Task 3), `Editor`, `Journal.draft.sessionId`, `AuditNote`.
- Produces: `AuditStage({ journal, update, engine })`.
  - Music and a draft present: uses the session JournalView already opened and renders `<Editor embedded .../>`. If `openAudioSession` throws "missing" show "The browser cleared this draft's audio. Upload it again in step 3." (written stages stay usable).
  - Music with no draft: "Add a draft in step 3 to listen and pin notes."
  - Other types: a plain list of notes (text, resolved tick, delete), stored in `journal.auditNotes`, with the heading "Critical audit" and the line "Notes here feed Tighten up."
  - The section heading is "4 Critical audit" for every type (only the contents differ).

- [ ] **Step 1: Failing e2e:** `"music audit: pin a note on the draft and keep it after reload"` (upload wav in step 3, scroll to section 4, press `C`, type a note, reload, open the stage, assert the note). `"software audit is a plain notes list"`.
- [ ] **Step 2: Run;** FAIL. **Step 3: Implement.** Pause playback when the section scrolls out of view or the journal closes. Audit and Release share the one loaded audio session and engine, so only one thing plays at a time: starting one pauses the other. **Step 4: Run** build and e2e; PASS.
- [ ] **Step 5: Commit** "Critical audit stage".

### Task 10: Release and reflect

**Files:**
- Create: `src/components/journal/ReleaseStage.tsx`
- Modify: `tests/e2e/journal.spec.ts`

**Interfaces:**
- Consumes: `analyseReference`, `REFERENCE_KEY`, `saveProject`, `matchGainDb`, `Engine.listen`, `Engine.setReference`, `putFile`.
- Produces: `ReleaseStage({ journal, update, engine })`.
  - Final upload slot (same replace/remove confirm rule).
  - Toggle with two buttons, "Draft" and "Final", `aria-pressed` set on the active one.
  - Music: Final is stored as the session's reference (`${sessionId}/ref`) exactly as `Editor` does, and the toggle calls `engine.listen("mix" | "ref")` with a Play/Pause button; levels are matched by the existing loudness match. Shows "Final is X dB louder/quieter than the draft" using integrated loudness values.
  - Other types: Final stored at `fileKey(id, "final")`; the toggle swaps what shows: image (`img`), video (`video controls`), audio (`audio controls`) or a file name with an "Open" link (object URL), for draft and final.
  - A "What did you learn? What would you do again?" reflection `NotesField` bound to `journal.reflection`.
  - A header button "Export journal" is added in Task 11, not here.

- [ ] **Step 1: Failing e2e:** `"release toggles between draft and final"` for a visual journal (two small PNGs, assert the displayed `img` src changes on toggle) and for music (two wavs; assert `aria-pressed` flips and the reference level line appears). Reflection text persists after reload.
- [ ] **Step 2: Run;** FAIL. **Step 3: Implement.** **Step 4: Run** build and e2e; PASS.
- [ ] **Step 5: Commit** "Release and reflect A/B".

### Task 11: Backup export and import

**Files:**
- Create: `src/lib/journalFile.ts`
- Modify: `src/components/journal/JournalView.tsx` (Export button), `src/components/Library.tsx` (Import button)
- Test: `tests/journalFile.test.ts`, `tests/e2e/journal.spec.ts`

**Interfaces:**
- Consumes: `journalDb` functions, `Note` and `Project` types.
- Produces: file extension `.journal`. Layout: 8-byte little-endian header length, UTF-8 JSON header `{ format: "creative-journal", version: 1, journal, session?: { notes: Note[], name: string }, entries: { key: string; type: string; size: number }[] }`, then each entry's bytes in order. Built with `new Blob([...])` so large audio is never held as one string.
  - `exportJournal(id: string): Promise<Blob>` (blobs: every `files` entry, plus for music the session's stem audio at key `session/audio` and reference at `session/ref`).
  - `readJournalFile(file: Blob): Promise<{ journal: Journal; entries: Map<string, Blob>; sessionNotes: Note[] | null }>`. Throws `JournalFileError` (with a plain message) for wrong format, `version > 1`, bad lengths or truncated data.
  - `importJournal(file: File, engine: Engine): Promise<Journal>` always creates copies with new ids, restores files under the new id, and for music re-runs `importStems([audio])` and `analyseReference` on the saved audio, then reattaches the notes and reference. Never overwrites an existing journal.
- Journal export is also offered as "Export journal" from the library row menu.

- [ ] **Step 1: Write failing tests** in `tests/journalFile.test.ts`: round-trip a non-music journal with two blobs (same bytes back, new id, original untouched); `readJournalFile` rejects (a) plain JSON, (b) a file cut in half, (c) `version: 2`, each with `JournalFileError`. E2E: `"export then import restores a journal as a copy"` (download via Playwright `waitForEvent("download")`, import with the file input, two journals with the same name listed).
- [ ] **Step 2: Run;** FAIL. **Step 3: Implement.** **Step 4: Run** `npm test`, build, e2e; PASS.
- [ ] **Step 5: Commit** "Journal backup export and import".

### Task 12: Docs, copy and final pass

**Files:**
- Modify: `README.md`, `learning-journal.md`, `src/app/layout.tsx`
- Test: whole suite

- [ ] **Step 1:** Rewrite `README.md` intro and "What it does" for the journal (keep the sections on loudness, sample-locked playback, sharing and live links, which still apply to the audit). Remove stem-only shortcuts from the shortcut list. Add a dated `learning-journal.md` entry in the existing format (what we built, what went wrong, new concepts in plain English, "Your step").
- [ ] **Step 2:** Add one end-to-end test `"six stages in order for a music journal"` walking Brief to Release with tiny fixtures, asserting no console errors via `watchErrors`.
- [ ] **Step 3:** Run `npm test`, `npm run build`, `npm run test:e2e`; all PASS. Also run the existing live and exchange specs (they are in the suite) to confirm the plugin-facing features still work.
- [ ] **Step 4: Commit** "Docs and final pass". Push the branch only; Tyler decides on a pull request.

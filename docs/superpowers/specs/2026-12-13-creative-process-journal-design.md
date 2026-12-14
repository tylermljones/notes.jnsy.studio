# Creative process journal: design

## Intent
Turn Stem Notes (notes.jnsy.studio) into a creative process journal. A project moves through six stages: Brief, Taste shopping, Asset creation, Assemble draft, Critical audit, Tighten up, Release and reflect. Everything is saved in the visitor's own browser, so other people can use it with no account.

Why: Tyler wants one place where a project keeps its thinking from first inspiration to release, with the timestamped listening notes (today's core feature) living inside it as the audit step for music.

## Goals
- A project is a list of stages in a left rail; each stage is its own page.
- A "what are we working on today" picker (music, software, design/visual, other) sets which tools appear. Music turns on waveform notes in the audit.
- Data stays in the browser (IndexedDB). Add export and import of a whole project as one file, so clearing browser data is not a disaster.
- Reuse the existing audio engine, waveform, loudness, note pinning and A/B player for one-file audits and the Release toggle.

## Non-goals
- No accounts, no server storage of journals, no sync between devices.
- Software audit tooling (Tyler will find another way). For non-music types the audit is plain notes.
- Not removing live links, the `.stemnotes` format or the Stem Notes Inbox plugin in this round.

## Anti-goals
- Do not break the `.stemnotes` format (version 1) or live links: the plugin in `stem-notes-inbox` depends on them.
- Do not lose any existing saved sessions in people's browsers.

## Constraints
- Next.js app, IndexedDB via `idb`, no new backend. Audio and images must stay on the device.
- Browser storage is limited, so show sizes and warn on very large uploads.
- Tyler is on Windows and is not a coder: plain-English UI copy, NZ English, no em-dashes.

## Approaches considered
1. Rebuild from scratch as a new app. Cleanest, but throws away tested audio code. Rejected.
2. Wrap the existing app: add a new journal layer, remove the stem-only UI, reuse the audio parts. Chosen (recommended, agreed).
3. Keep Stem Notes untouched and add the journal beside it. Least risk, but leaves the confusing stem UI Tyler wants gone. Rejected.

## Design

### Shape of a project
A `Journal` record: id, name, type (music | software | visual | other), dates, and one section per stage. Stored in a new IndexedDB store. Existing `Project` (audio session) records stay as they are and are linked from a journal's audit and draft sections.

### The stages
1. Brief: written notes (inspiration, overall idea, wants). Holds the type picker. Changing type changes which tools show; it never deletes data.
2. Taste shopping: mood board of links (with title and note) and dropped or pasted images. Images are stored as blobs in the browser.
3. Asset creation: list of assets, each with a name, a type and a "why this is here" line. Optional file attachment.
4. Assemble draft: one upload slot for the first iteration (audio for music; any file or link otherwise). Replacing it asks first.
5. Critical audit: for music, the existing waveform, playback and pinned timestamp notes, working on the single draft file. For other types, a plain list of notes with done ticks.
6. Tighten up: written notes (mixdown notes, design redirection, code changes).
7. Release and reflect: a toggle between Draft and Final (second upload slot), a reflection text box. For music, A/B uses the existing reference-style player, level-matched by loudness.

(Tyler listed six names but numbered through Brief as step zero, so the rail shows Brief plus six numbered stages. My call: rail reads "Brief, then 1 to 6", as written.)

### Removed
Multi-stem playback: stem lanes, per-stem mute/solo/volume, folder import, stem kind and naming, the stem list. Audit uses a single file.

### Kept untouched for now
Live links, share link, `.stemnotes` import and export, MIDI markers, plugin download link. They keep working on audit notes (a single-file session has a mix lane and no stems).

### Home screen
Library lists journals (name, type, last stage touched). Old audio sessions appear in the same list with a "legacy session" label and still open as before. My call: no automatic conversion of old sessions.

### Backup
"Export project" writes one file (JSON plus embedded blobs). "Import project" restores it. My call: a zip is overkill; use a single file the app defines.

## Left to the builder
Visual styling within the existing look, empty states, exact copy, file size limits, test coverage (unit tests for storage and export/import, a Playwright path through the six stages).

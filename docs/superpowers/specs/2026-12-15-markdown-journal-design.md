# Markdown journal format: design

## Intent
Let a journal be written as one Markdown file and imported into the right sections, and let any journal be downloaded in the same format. Claude (or anyone) can then draft journal text anywhere and drop it in.

Why: journals live only in the browser, so nothing outside the app can reach them. The `.journal` file is a binary container, so it's no use for writing by hand. Markdown fixes both.

## Goals
- One documented format whose headings match the stage names in the app.
- "Import Markdown" on the journal list creates a new journal from a `.md` file.
- "Download as Markdown" on a journal writes the same format, so export then import round-trips the text.
- Anything not understood is reported, never dropped silently.

## Non-goals
- No audio, images or recordings in Markdown. Add those in the app afterwards.
- No merging into an existing journal. Import always makes a new one, like `.journal` import.
- No timestamped waveform notes in version one (`- [2:14] note`). They need loaded audio to attach to.
- No server, no MCP in this round.

## The format

```markdown
---
journal: Midnight Drive
type: music
---

## Brief
### Inspiration
Free text.
### Idea
Free text.
### What I want
Free text.

## Moodboard
- [Title](https://example.com) - why it's here

## Asset creation
- Bass line (synth): why it's there

## Critical audit
- [ ] An open note
- [x] A note already dealt with

## Tighten up
Free text.

## Release and reflect
### Links
- [Title](https://example.com) - note
### Reflection
Free text.
```

### Rules
- Front matter: `journal` is the name (default "Imported journal"), `type` is `music`, `software`, `visual` or `other` (default `other`). An unknown type falls back to `other` and is reported.
- Headings match loosely: case ignored, a leading number ignored (`## 1 Moodboard`), the old name `Taste shopping` still works, and the type's own Tighten up label is accepted too. Section headings are `##`, Brief and Release sub-headings are `###`.
- Every section is optional.
- Free-text sections keep their text as written, trimmed.
- Taste and Release links: `- [Title](url) - note`. The separator can be ` - ` or ` – `. A bare `- https://url` also works, with the address as the title. Only `http` and `https` links are kept (same rule as `safeUrl`). A rejected line is reported.
- Assets: `- Name (kind): why`. Kind is optional and defaults to `other`; the `: why` part is optional.
- Audit: `- [ ] text` is open, `- [x] text` is resolved. A plain `- text` is open.
- Anything else (an unknown `##` heading, a line in a list section that isn't a list item, text outside any section) goes into the "couldn't place" report with its line number.
- Headings inside fenced code blocks are not headings.

## Anti-goals
- Don't change the `.journal` or `.stemnotes` formats.
- Don't overwrite or touch an existing journal on import.

## Constraints
- Pure functions in `src/lib/journalMarkdown.ts`, no browser APIs, so the unit tests run in plain Node like the rest.
- NZ English and no em-dashes in app copy.
- Markdown files are capped at 1 MB to stop an accidental huge drop.

## How we'll know it works
- Unit tests: every rule above, plus export then parse gives back the same text.
- A browser check: import a sample file and see each section filled; download a journal and import it again.
- `npm test` and `npm run build` pass.

## Decision log
- 2026-12-15: Import creates a new journal, and Markdown export is included so the format round-trips. Agreed with Tyler.

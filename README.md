# Creative journal (formerly Stem Notes)

A journal for taking a creative project from first idea to release, kept in your own browser so anyone can use it with no account. Live at [notes.jnsy.studio](https://notes.jnsy.studio).

To see a filled-in example, open [notes.jnsy.studio/demo](https://notes.jnsy.studio/demo). It's saved in your browser like any journal, but never synced.

Each project is one long page that holds the whole process, in order: a brief, a moodboard, asset creation, an assembled draft, a critical audit, tightening up, and release and reflection. For music, the audit is the original Stem Notes tool: a waveform with timestamped notes pinned to the exact second they are about.

I spent years as a music producer and engineer, so I wanted my own process written down somewhere I'd actually use it. I designed it and direct the work, and built it with Claude as the engineer. It's part of my portfolio at [jnsy.studio](https://jnsy.studio).

## What it does

One page per project, with a sticky list on the left that jumps to each section:

- Brief: a "what are we working on today" picker (music, software, visual, something else), then written notes for the inspiration, the overall idea and what you want. The type decides which tools show up. Changing it never deletes anything.
- 1 Moodboard: links and images (drop, paste or pick). Dragging a link or picture in from another window saves it as a link. Links must be web addresses; images are stored in the browser.
- 2 Asset creation: a list of what goes into the project, each with a reason it's there and an optional attached file.
- 3 Assemble draft: one upload slot for the first iteration. Music takes one audio file; other types take any file.
- 4 Critical audit: for music, the draft's RGB frequency waveform with loudness (LUFS), looping, zoom, and timestamped notes. For other types, a plain list of audit notes.
- 5 Tighten up: written notes, with the heading and prompt changing by project type (mixdown notes, code changes, design redirection).
- 6 Release and reflect: upload the final version and toggle between draft and final (music is level-matched, so you hear the difference in sound, not volume), then add screenshots, screen recordings (up to 500 MB each) and links as proof it shipped, and write what you learned.
- Export a whole journal as one `.journal` file and import it again, so clearing browser data isn't a disaster. Importing always adds a copy.
- Write a journal as Markdown and import it, or download any journal's text as Markdown. The format is in [docs/superpowers/specs/2026-12-15-markdown-journal-design.md](docs/superpowers/specs/2026-12-15-markdown-journal-design.md). Files and pictures stay in the app, and a line that can't be placed is listed after the import, never dropped quietly.

Still here from Stem Notes: share links and `.stemnotes` files for audit notes, DAW marker files, live links, and the Stem Notes Inbox plugin.

Audio audit shortcuts (click the audit first so it has the keyboard): `Space` play/pause · `C` add note · `←/→` 5 s · `Shift+←/→` 1 s · `L` loop the selection · `=`/`-` zoom · `Ctrl`+scroll zoom at the pointer · `Shift`+scroll move along · `Home` back to start · `Esc` clear selection

Stem lanes, per-stem mute and solo, and folder import were removed. Older multi-stem sessions still open and play as the summed mix.

## How it works

### Loudness you can trust

Loudness uses the exact BS.1770 K-weighting coefficients, derived the same way as libebur128, so it's correct at any sample rate rather than only at 48 kHz. Integrated loudness is checked against ffmpeg's `ebur128` filter, and the unit tests use the EBU Tech 3341 test cases. Analysis runs once per file at 10 ms resolution and is saved, so reopening a session only decodes the audio.

### Sample-locked playback

Every stem is scheduled to start on the same tick of one `AudioContext` clock, so they stay locked through play, pause and seek. Mute and solo follow DAW rules (if anything is soloed only soloed stems play, and mute always wins), and every change fades over a few milliseconds so it doesn't click.

### Listening tools

Drag a range and press `L` to loop it. Every stem uses the browser's own sample-accurate looping from the same clock tick, so they wrap together. Zoom only redraws (the analysis is already stored at 100 values a second), down to 3 seconds across, and the view turns the page when the playhead runs off the edge while playing.

One reference track per session is saved with it but kept out of the mix lane and the loudness numbers. It plays from the same position on the same clock, so `R` switches instantly, and it's turned up or down by the difference in integrated loudness (boosts capped at +6 dB), so the comparison is tone and balance, not volume.

### Heavy work off the main thread

Stems are decoded one at a time and measured in a small, reused pool of Web Workers, with progress and cancel. Before decoding, a small WAV/AIFF header reader estimates memory, so very large sessions (over about 1.5 GB of decoded audio) get a warning. Stereo files whose channels are identical are kept as mono, which halves their memory.

### Colour that means something

Colour is relative per track: each band is normalised to its own 90th percentile, then the strongest band at each moment is fully saturated. Stem lanes are coloured against the mix's band levels, so a bass stem reads red and hats read blue.

### Forgiving import

Only audio files are picked up (`wav aif aiff flac mp3 m4a ogg opus`) and macOS `._` files are skipped. Names are tidied (`03_Vox Lead_bounce.wav` becomes `vox lead`) and a kind is guessed from the name (drums, bass, keys, synth, guitar, vox, fx, other); both can be changed. Lanes follow track numbers if every file has one, otherwise they're grouped by kind. A stem more than 50 ms shorter than the rest gets a warning, since it was probably bounced from a different start point.

### Sharing with no server

A share link carries the notes compressed (with the browser's `CompressionStream`) inside the part after `#`, which browsers never send to a server. No audio is ever in a link or file. Whoever opens it sees the notes waiting on the start screen and drops in the same mix or stems; if a saved session matches, they can open it in one click. Links over about 8,000 characters get unreliable in mail and chat apps, so those fall back to a file.

The `.stemnotes` file is JSON with a `format` and `version`, so other tools can rely on it. Notes keep their ids, so bringing the same notes in twice adds nothing, and a reply with notes ticked done updates them. An import never deletes anything. Stems are matched by id, then name, then file name; notes for a missing stem go on the mix.

The DAW markers are a one-track MIDI file with a tempo, 4/4, and a marker per note (`3 vox: harsh S's`). MIDI measures time in beats, so it asks for the project's tempo and start bar to put each marker at the right second.

### Live links the server can't read

A live link looks like `notes.jnsy.studio/#live=<key>`. The key is 32 random bytes made in your browser, and like a share link it sits after the `#`, so it's never sent to the server. From it each side derives three things with HKDF (a standard way to turn one secret into several): a room id the server files the notes under, a write token that proves you may change them, and an encryption key that never leaves the device.

Notes are encrypted with XChaCha20-Poly1305 (via the audited `@noble/ciphers`) before they're sent, with the room id bound in so a blob can't be moved to another room. The server stores four things per room: the room id, a hash of the write token, a version number and the encrypted blob. Rooms expire after 90 days without a change, and anyone with the link can stop sharing, which deletes the room.

Each open session checks for changes every 5 seconds while the page is visible (an unchanged room costs one tiny "not modified" reply) and sends its own edits within a second. Writes say which version they built on; if someone else got in first the server refuses, and the client fetches, merges and tries again, so two people can't overwrite each other. Merging is three-way: each session remembers the last copy both sides agreed on, so it can tell an edit from a deletion. A note changed on only one side takes that change; changed on both, the later edit wins; deleted on one side but edited on the other, the edit wins so no work disappears. Each person's stems have their own ids, so notes are translated by stem name, and a note on a stem you don't have shows on your mix but keeps its stem for everyone else.

The same steps are written down as test vectors (`tests/fixtures/live-vectors.json`) and cross-checked against Node's own HKDF, so the C++ plugin can prove it agrees byte for byte.

### Journal sync

"Sync my journals" on the start screen makes a private link like `notes.jnsy.studio/#sync=<key>`. Open it on a second device, press "Join sync", and your journals appear there. The menu also shows a QR code of the link, so a phone can scan it instead of typing. A phone's camera app opens links in the browser, never the installed app (iPhones can't do otherwise), so in the installed app use the join box under "Sync my journals": paste the link or press "Scan QR code". After that, edits on either device show up on the other within a few seconds, and writing offline sends when you're back online. There is no account: the link is the key, so treat it like a password.

It reuses the live link design above with its own key type (a sync key can't open an audio room). The whole library travels as one encrypted text document in the same Redis, with no expiry and a 2 MB cap. Pictures sync too, as smaller encrypted copies. Originals, audio, video, PDFs and other files stay on the device they were added on, and the other device shows a placeholder for them. If both devices edit the same text, both versions are kept under an "Other version" heading. "Stop sync" deletes the server copies and leaves the journals on every device. The design, including the limits on how many links can be made, is in [docs/design.md](docs/design.md).

To set up picture sync on the live site: in the Vercel project, open Storage, create a Blob store with Private access, connect it to the project, then redeploy. Without it, text still syncs and the sync menu says pictures can't sync.

### Voice sketches

Music journals can hold voice sketches in Asset creation, for getting a song idea down before opening a DAW.

1. Press "Add voice sketch", name it for the section of the song (Verse, Chorus), pick a tempo and bar count, and put headphones on. Without them the earlier layers bleed into the new one. The loop is always bars x 4 beats at your tempo, and it locks once you record the first layer.
2. Press "Record layer" and allow the microphone when your browser asks. After a one-bar count-in it records one pass of the loop while playing the layers you already have. Each take is a new layer. The click can be switched on or off at any time.
3. Each layer has a name, volume, mute, solo and delete. Each card has a notes box.
4. Use one card per section. A new card starts at the previous card's tempo, and Up and Down reorder the cards.

The microphone is on only while recording. It works offline once the app is cached. Layer audio does not sync between devices yet: the other device shows the layers with "File is on your other device". How it is built is in [docs/design.md](docs/design.md).

### Install and use offline

The app can be installed and opens with no connection. It needs one online visit first, so it can save itself to the device.

- Chrome (Windows, Android): use the install icon in the address bar, or the menu's "Install app".
- iPhone: in Safari, Share, then "Add to Home Screen".

When a new version is ready you'll see "New version ready." and a Reload button. Nothing changes until you press it, so an update never interrupts what you're writing. Sync and pasted video or audio players still need a connection, and say so when you're offline. How it works is in [docs/design.md](docs/design.md).

### Where things are stored

Journals live in IndexedDB (`journals`, with their uploaded files in `files`); a music draft is also saved as a one-file audio session (`projects`, `audio`) that the audit opens. Everything stays in the browser, so it is per device and per browser: use Export journal for backups. Sessions from earlier versions upgrade in place and keep their notes.

## Stack

- Next.js and React with TypeScript, hosted on Vercel. Pages are static; a few small API routes serve live links and journal sync.
- Live link and journal sync storage: Redis through Vercel (a `REDIS_URL` connection, or Upstash's REST API), plus a private Vercel Blob store for synced pictures. Tests and local development use in-memory stores. Set `REDIS_TEST_URL` to run the store tests against a real Redis.
- Web Audio for playback, Web Workers for analysis, IndexedDB (via `idb`) for storage.
- Unit tests with Node's built-in test runner; a browser test with Playwright.
- `next.config.ts` sends a strict content security policy and the usual hardening headers. Dependabot checks dependencies weekly.

## Run it

```
npm install
npm run dev       # http://localhost:3000
npm test          # unit tests: DSP (EBU Tech 3341), stems, WAV/AIFF headers, database migration, sharing, markers, live links, voice sketch timing
npm run build     # production build, then writes public/sw.js (the offline worker, not committed)
npm run test:e2e  # builds, then runs the Playwright browser tests against `next start`
```

The browser test needs Playwright's Chromium once: `npx playwright install chromium`.

Builds use webpack (`--webpack`) because Turbopack currently copies the analysis worker as a raw `.ts` file instead of compiling it.

## Layout

```
src/
  lib/dsp.ts               Pure DSP: K-weighting, LUFS gating, 3-band split, colour mapping, stem summing
  lib/stems.ts             Pure stem helpers: names, kinds, lane order, mute/solo rules, mono detection
  lib/audioHeader.ts       Pure WAV/AIFF header reader (for the memory estimate)
  lib/analysis.worker.ts   Runs analysis and the mix sum off the main thread
  lib/analyzeFile.ts       Worker pool, reused across stems
  lib/importStems.ts       Import pipeline: decode one at a time, analyse in the pool, progress, cancel
  lib/view.ts              Pure: zoom window, page-turning, ruler steps, loop timing
  lib/exchange.ts          Pure: .stemnotes file, share links, merging, text list, MIDI markers
  lib/live.ts              Pure: live link keys, encryption, three-way merge
  lib/liveSync.ts          Keeps a session in step with its live link (fetch, merge, send, retry)
  lib/liveServer.ts        Live link server logic and stores (memory, Redis), kept apart from Next for testing
  lib/library.ts           Pure: the whole journal library as one text document, files left out
  lib/libraryMerge.ts      Pure: three-way merge of two library documents
  lib/librarySync.ts       Journal sync loop (fetch, merge, save, send, retry, offline)
  lib/syncLink.ts          Pure: build a sync link, decide join / same / replace
  lib/qrCode.ts            Pure: turn the sync link into QR code SVG path data
  app/api/sync/[room]/     The journal sync API route
  app/api/sync/[room]/picture/[id]/  Upload and download one synced picture
  lib/pictures.ts          Pure: which pictures sync, size limits, names of downloaded copies
  lib/pictureShrink.ts     Makes the smaller JPEG copy of a picture
  lib/pictureSync.ts       Uploads this device's pictures and fetches the other device's
  lib/picturesSent.ts      Remembers which pictures never need sending again
  lib/pictureServer.ts     Picture storage server logic and stores (memory, Vercel Blob)
  components/journal/OtherDevicePicture.tsx  Shows a synced copy (with useSyncedPicture.ts)
  lib/qrScan.ts            Pure: read a QR code out of camera pixels (jsqr)
  components/SyncMenu.tsx  Start screen sync menu: turn on, copy link, QR code, status, stop
  components/JoinByLink.tsx  Join box (shown while sync is off): paste a link or scan a QR code
  app/api/live/[room]/     The live link API route
  lib/sketchPlayer.ts      Voice sketch playback and recording on its own Engine
  lib/sketchRecorder.ts    Opens the microphone and collects its samples (worklet in public/sketch-recorder.worklet.js)
  lib/sketchTiming.ts      Pure: loop length, capture window, click schedule
  lib/sketchCard.ts        Pure: layer names, locking, add and remove layers, the draft mix
  lib/wav.ts               Pure: mono WAV encode and decode, layer mixing
  components/journal/VoiceSketch.tsx  The Voice sketch card
  lib/gatherFiles.ts       Files and folders from a drop or a picker
  lib/engine.ts            Multi-stem Web Audio playback on one AudioContext clock
  lib/db.ts                IndexedDB v3: projects, audio, journals, files; v1 migration
  lib/journal.ts           Pure: the journal model, stages, project types, safe links
  lib/journalDb.ts         Journal and file storage
  lib/journalFile.ts       Pure: the .journal backup container
  lib/journalBackup.ts     Export and import a journal
  lib/draft.ts             Add or remove a draft (music becomes an audio session)
  lib/shownFile.ts         Temporary addresses for stored files, so a file can't run as a page of the site
  lib/session.ts           Open a saved audio session into the player
  components/journal/      The journal page: one component per stage, plus the stage rail
  components/Timeline.tsx  The timeline: waveform, one playhead, selection, markers
  components/Editor.tsx    Audit player: transport, notes list, shortcuts (also the old session view)
  components/ShareMenu.tsx Share & export panel
  app/page.tsx             Start screen: journals, plus the older audio-notes flow (drop zone, recent sessions)
  lib/useOnline.ts         Hook for the browser's online/offline state
  components/SiteBar.tsx   The blue bar on every page that links back to jnsy.studio
  components/AppUpdate.tsx Registers the offline worker and shows the "New version ready." prompt
  app/manifest.ts          Web app manifest (name, colours, icons)
public/icons/              App icons (made by scripts/make-icons.mjs)
scripts/make-sw.mjs        Writes public/sw.js after the build, using swBuild.mjs and sw.template.js
tests/*.test.ts            Unit tests
tests/e2e/                 Playwright browser tests (some run two browsers on one live or sync link)
```

The DSP, stem and header code is kept pure (no browser APIs) so it can be unit tested in Node.

## Roadmap

1. ~~Single track: upload, RGB waveform, LUFS lines, timestamped notes, saved locally~~
2. ~~Multiple stems: synced playback, mute and solo, lanes, notes tied to a stem~~
3. ~~Get notes out: share links, `.stemnotes` files, text, DAW markers~~
4. ~~Listening tools: loop a selection, zoom and scroll, reference track A/B at matched loudness, note search~~
5. ~~Stem Notes Inbox: a VST3 plugin (JUCE, separate repo) that reads a link or `.stemnotes` file and shows the notes against the DAW playhead~~
6. ~~Live links, in the web app and the plugin~~
7. ~~Creative process journal: one page per project, six stages, browser-saved, export and import~~
8. Later: a software audit, PDF export, library limits and pinning, a bundled demo session

The plugin, [Stem Notes Inbox](https://github.com/tylermljones/stem-notes-inbox), is a Windows VST3: [download the latest](https://github.com/tylermljones/stem-notes-inbox/releases/latest/download/Stem-Notes-Inbox-Windows.zip).

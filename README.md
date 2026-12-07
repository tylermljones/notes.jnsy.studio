# Stem Notes

Timestamped notes on mixes and stems, so feedback lands at the exact second, and on the exact part, it's about. Live at [notes.jnsy.studio](https://notes.jnsy.studio).

Mix feedback usually arrives as "the vocal's a bit loud around the second chorus". Stem Notes lets you drop in a mix or a folder of stems, hear them in sync, and pin a note to a moment or a range, on one stem or the whole mix. Everything runs and is stored in the browser, with no accounts, and the audio never leaves your machine. The one exception is live links, and even then the server only ever holds encrypted notes it can't read.

I spent years as a music producer and engineer, so this is a tool I wanted myself. I designed it and direct the work, and built it with Claude as the engineer. It's part of my portfolio at [jnsy.studio](https://jnsy.studio).

## What it does

- Drop in a mix, several stems, or a whole folder (up to 16 stems).
- Stems play back sample-locked, with mute, solo and volume per stem, following DAW rules.
- Each stem gets its own waveform lane under a mix lane (the stems summed).
- An RGB frequency waveform: lows red (under 200 Hz), mids green, highs blue (over 2.5 kHz).
- Waveform height is plotted in LUFS, with reference lines at −6, −9, −14 (the streaming target) and −23.
- Integrated, max short-term and max momentary loudness (ITU-R BS.1770-4 / EBU R128), plus sample peak.
- Click to seek, drag to select a range, and add a note at the playhead or on the range.
- Mark notes done, delete them, and jump to them from the list or from markers on the waveform.
- Sessions are saved in IndexedDB and listed on the start screen.
- Listening tools: loop a selected range, zoom and scroll the timeline, and A/B against a reference track played at the mix's loudness. Search the notes.
- Share and export: send notes as a link or a `.stemnotes` file, copy them as text, or download a MIDI file of markers for your DAW. Bring notes back in without duplicates.
- Live links: share a session's notes so they stay in step between people (and the Stem Notes Inbox plugin) within seconds, end-to-end encrypted.

Shortcuts: `Space` play/pause · `C` add note · `←/→` 5 s · `Shift+←/→` 1 s · `↑/↓` move lane focus · `M` mute focused stem · `S` solo focused stem · `Shift+S` clear solos · `0` unmute and unsolo all · `L` loop the selection · `=`/`-` zoom · `Ctrl`+scroll zoom at the pointer · `Shift`+scroll move along · `R` mix / reference · `Home` back to start · `Esc` clear selection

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

### Notes on the right lane

A note goes on the lane where you started dragging, or the lane you last clicked, or the whole mix. Change it any time with the chip next to the note. "Solo on jump" solos a stem note's stem when you click its time. Sessions from the single-track version are upgraded in place to one-stem sessions, with their notes kept.

## Stack

- Next.js and React with TypeScript, hosted on Vercel. Pages are static; one small API route serves live links.
- Live link storage: Redis through Vercel (a `REDIS_URL` connection, or Upstash's REST API), with an in-memory store for tests and local development. Set `REDIS_TEST_URL` to run the store tests against a real Redis.
- Web Audio for playback, Web Workers for analysis, IndexedDB (via `idb`) for storage.
- Unit tests with Node's built-in test runner; a browser test with Playwright.
- `next.config.ts` sends a strict content security policy and the usual hardening headers. Dependabot checks dependencies weekly.

## Run it

```
npm install
npm run dev       # http://localhost:3000
npm test          # unit tests: DSP (EBU Tech 3341), stems, WAV/AIFF headers, database migration, sharing, markers, live links
npm run build     # production build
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
  app/api/live/[room]/     The live link API route
  lib/gatherFiles.ts       Files and folders from a drop or a picker
  lib/engine.ts            Multi-stem Web Audio playback on one AudioContext clock
  lib/db.ts                IndexedDB v2: projects (stems, mix, notes) and per-stem audio, v1 migration
  components/Timeline.tsx  Shared timeline: mix lane, stem lanes and headers, one playhead, selection, markers
  components/Editor.tsx    Session header, transport, notes list and filter, shortcuts
  components/ShareMenu.tsx Share & export panel
  app/page.tsx             Start screen (drop zone, import progress, recent sessions)
tests/*.test.ts            Unit tests
tests/e2e/                 Playwright browser tests (one runs two browsers on one live link)
```

The DSP, stem and header code is kept pure (no browser APIs) so it can be unit tested in Node.

## Roadmap

1. ~~Single track: upload, RGB waveform, LUFS lines, timestamped notes, saved locally~~
2. ~~Multiple stems: synced playback, mute and solo, lanes, notes tied to a stem~~
3. ~~Get notes out: share links, `.stemnotes` files, text, DAW markers~~
4. ~~Listening tools: loop a selection, zoom and scroll, reference track A/B at matched loudness, note search~~
5. ~~Stem Notes Inbox: a VST3 plugin (JUCE, separate repo) that reads a link or `.stemnotes` file and shows the notes against the DAW playhead~~
6. ~~Live links, in the web app and the plugin~~
7. Later: PDF export, library limits and pinning, a bundled demo session, styling to match jnsy.studio

The plugin, [Stem Notes Inbox](https://github.com/tylermljones/stem-notes-inbox), is a Windows VST3: [download the latest](https://github.com/tylermljones/stem-notes-inbox/releases/latest/download/Stem-Notes-Inbox-Windows.zip).

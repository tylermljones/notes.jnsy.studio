# Stem Notes

Leave timestamped notes on mixes, so feedback lands at the exact second it's about.
Lives at **notes.jnsy.studio**. Everything runs and is stored in the browser: no accounts, no server.

## What it does

- Drop in a mix, several stems, or a whole folder of stems (up to 16)
- Stems play back sample-locked, with mute, solo and volume per stem
- Each stem gets its own waveform lane under a mix lane (the sum of the stems)
- Notes can be pinned to one stem or to the whole mix
- RGB frequency waveform (rekordbox-style): lows red (<200 Hz), mids green, highs blue (>2.5 kHz)
- Waveform height is plotted in LUFS, with reference lines at −6, −9, −14 (streaming target) and −23 behind it
- Integrated, max short-term, and max momentary loudness (ITU-R BS.1770-4 / EBU R128) and sample peak
- Click to seek, drag to select a range, and notes at the playhead or on a range
- Mark notes done, delete them, jump to them from the list or from the markers on the waveform
- Saved in IndexedDB. Recent tracks are listed on the start screen.
- **Listening tools:** loop a selected range, zoom and scroll the timeline, and A/B against a reference track played at the mix's loudness. Search the notes.
- **Share & export:** send notes as a link or a `.stemnotes` file, copy them as text, or download a MIDI file of markers for your DAW. Bring notes back in from a file or link, without duplicates.

Shortcuts: `Space` play/pause · `C` add note · `←/→` 5 s · `Shift+←/→` 1 s · `↑/↓` move lane focus · `M` mute focused stem · `S` solo focused stem · `Shift+S` clear solos · `0` unmute and unsolo all · `L` loop the selection · `=`/`-` zoom · `Ctrl`+scroll zoom at the pointer · `Shift`+scroll move along · `R` mix / reference · `Home` back to start · `Esc` clear selection

## How stems work

- **Import.** Drop several files or a folder, or use "choose a folder". Only audio files are picked up (`wav aif aiff flac mp3 m4a ogg opus`), and macOS `._` files are skipped. Names are tidied (`03_Vox Lead_bounce.wav` → `vox lead`) and a kind is guessed from the name (drums, bass, keys, synth, guitar, vox, fx, other). Both can be changed later. Lanes follow track numbers if every file has one, otherwise they're grouped by kind.
- **Checks.** Stems shorter than the rest by more than 50 ms get a warning, since they were probably bounced from a different start point. Very large sessions (over about 1.5 GB of decoded audio) get a memory warning. Stereo files whose left and right are identical are kept as mono, which halves their memory.
- **Analysis.** Stems are decoded one at a time and measured in a small pool of background workers. The mix lane and the header numbers come from the stems summed together, which is not the same as your mastered bounce.
- **Playback.** Every stem is scheduled to start on the exact same tick of the audio clock, so they stay locked through play, pause and seek. Mute and solo follow DAW rules: if anything is soloed, only soloed stems play, and mute always wins. Changes fade over a few milliseconds so they don't click.
- **Notes.** A note goes on the lane where you started dragging, or the lane you last clicked, or the whole mix if neither. Change it any time with the chip next to the note. "Solo on jump" solos a stem note's stem when you click its time.
- **Colour.** Stem lanes use the same LUFS scale as the mix, and are coloured against the mix's band levels, so a bass stem reads red and hats read blue.
- **Old projects.** Phase 1 projects are upgraded in place to one-stem sessions, with their notes kept.

## How the listening tools work

- **Loop.** Drag a range and press `L` (or loop a range note by clicking it, then `L`). Every stem uses the browser's own sample-accurate looping and starts on the same clock tick, so they wrap together. A stem shorter than the loop's end would wrap early; such stems already get a warning at import.
- **Zoom.** The analysis is stored at 100 values a second, so zooming only redraws; nothing is re-measured. Closest zoom shows 3 seconds. While playing, the view turns the page when the playhead runs off the edge. A strip under the ruler shows where you are; click or drag it to move.
- **Reference.** One reference track per session, saved with it but never added to the mix lane or the loudness numbers. It's played from the same position as the stems, on the same clock, so `R` switches instantly. It's turned up or down by the difference in integrated loudness (boosts are capped at +6 dB), so you compare tone and balance, not volume. The match is against the measured sum of all stems, so muting stems or moving faders shifts it a little.

## How sharing works

- **No server.** A share link carries the notes compressed inside the part after `#`, which browsers never send anywhere. No audio is ever in a link or file. Whoever opens it is shown the notes and drops in the same mix or stems; if a saved session matches (same session, or same length and name) they can open it in one click.
- **The `.stemnotes` file** is JSON with a `format` and `version`, so other tools (the planned DAW plugin) can rely on it. Links over about 8,000 characters fall back to the file.
- **Merging.** Notes keep their ids, so bringing the same notes in twice adds nothing, and a reply with notes ticked done updates them. Nothing is ever deleted by an import. Stems are matched by id, then name, then file name; notes for a stem that isn't there go on the mix.
- **DAW markers.** A one-track MIDI file holding a tempo, 4/4, and a marker per note (`3 vox: harsh S's`). Markers are placed in beats, so the tempo must match the DAW project's; "song starts at bar" shifts them if the song doesn't start at bar 1.

## Run it

```bash
npm install
npm run dev      # http://localhost:3000
npm test         # unit tests: DSP (EBU Tech 3341), stems, WAV/AIFF headers, database migration, sharing and markers
npm run build    # static export to ./out
npm run test:e2e # builds, then runs the Playwright browser test against ./out
```

The browser test needs Playwright's Chromium once: `npx playwright install chromium`.

Builds use webpack (`--webpack`) because Turbopack currently copies the analysis Web Worker as a raw `.ts` file instead of compiling it.

## Deploy (Vercel)

1. Push this folder to a new GitHub repo and import it in Vercel. It detects Next.js; the static export needs no extra settings.
2. In the Vercel project: Settings → Domains → add `notes.jnsy.studio`.
3. At your DNS provider for jnsy.studio, add a CNAME `notes` → `cname.vercel-dns.com` (Vercel shows the exact value).

## How it works

```
src/
  lib/dsp.ts               Pure DSP: K-weighting, LUFS gating, 3-band split, colour mapping, stem summing
  lib/stems.ts             Pure stem helpers: names, kinds, lane order, mute/solo rules, mono detection
  lib/audioHeader.ts       Pure WAV/AIFF header reader (for the memory estimate)
  lib/analysis.worker.ts   Runs analysis and the mix sum off the main thread
  lib/analyzeFile.ts       Worker pool, reused across stems
  lib/importStems.ts       Import and open pipelines: decode one at a time, analyse in the pool, progress, cancel
  lib/view.ts              Pure: zoom window, page-turning, ruler steps, loop timing
  lib/exchange.ts          Pure: .stemnotes file, share links, merging, text list, MIDI markers
  lib/gatherFiles.ts       Files and folders from a drop or a picker
  lib/engine.ts            Multi-stem Web Audio playback on one AudioContext clock
  lib/db.ts                IndexedDB v2: projects (stems, mix, notes) and per-stem audio, v1 migration
  components/Timeline.tsx  Shared timeline: mix lane, stem lanes and headers, one playhead, selection, markers
  components/Editor.tsx    Session header, transport, notes list and filter, shortcuts
  components/ShareMenu.tsx Share & export panel
  app/page.tsx             Start screen (drop zone, import progress, recent sessions)
tests/*.test.ts            Unit tests (node --test)
tests/e2e/                 Playwright browser test and a tiny static server
```

- **Analysis runs once per file** and is saved, so reopening a session only decodes the audio. Data is stored at 10 ms resolution (≈100 values/s).
- **Loudness** uses the exact BS.1770 K-weighting coefficients (same derivation as libebur128) for any sample rate. Integrated loudness is checked against ffmpeg's `ebur128` filter.
- **Colour** is relative per track: each band is normalised to its own 90th percentile, then the strongest band at each moment is fully saturated.

## Roadmap

1. ~~Single track: upload, RGB waveform, LUFS lines, timestamped notes, saved locally~~
2. ~~Multiple stems: synced playback, mute and solo, lanes, notes tied to a stem~~
3. ~~Get notes out: share links, `.stemnotes` files, text, DAW markers~~
4. ~~Listening tools: loop a selection, zoom and scroll, reference track A/B at matched loudness, note search~~
5. Stem Notes Inbox: a VST3 plugin (JUCE, separate repo) that reads a link or `.stemnotes` file and shows the notes against the DAW playhead
6. Later: PDF export, library limits and pinning, bundled demo project, "After hours" styling from jnsy.studio

# Stem Notes

Leave timestamped notes on mixes, so feedback lands at the exact second it's about.
Lives at **notes.jnsy.studio**. Everything runs and is stored in the browser: no accounts, no server.

## Phase 1 (this build)

- Drop in a WAV, AIFF, FLAC or MP3
- RGB frequency waveform (rekordbox-style): lows red (<200 Hz), mids green, highs blue (>2.5 kHz)
- Waveform height is plotted in LUFS, with reference lines at −6, −9, −14 (streaming target) and −23 behind it
- Integrated, max short-term, and max momentary loudness (ITU-R BS.1770-4 / EBU R128) and sample peak
- Click to seek, drag to select a range, and notes at the playhead or on a range
- Mark notes done, delete them, jump to them from the list or from the markers on the waveform
- Saved in IndexedDB. Recent tracks are listed on the start screen.

Shortcuts: `Space` play/pause · `C` add note · `←/→` 5 s · `Shift+←/→` 1 s · `Esc` clear selection

## Run it

```bash
npm install
npm run dev      # http://localhost:3000
npm test         # DSP tests (EBU Tech 3341 loudness reference, gating, band colours)
npm run build    # static export to ./out
```

Builds use webpack (`--webpack`) because Turbopack currently copies the analysis Web Worker as a raw `.ts` file instead of compiling it.

## Deploy (Vercel)

1. Push this folder to a new GitHub repo and import it in Vercel. It detects Next.js; the static export needs no extra settings.
2. In the Vercel project: Settings → Domains → add `notes.jnsy.studio`.
3. At your DNS provider for jnsy.studio, add a CNAME `notes` → `cname.vercel-dns.com` (Vercel shows the exact value).

## How it works

```
src/
  lib/dsp.ts               Pure DSP: K-weighting, LUFS gating, 3-band split, colour mapping
  lib/analysis.worker.ts   Runs dsp.analyze() off the main thread
  lib/analyzeFile.ts       Decode (main thread) → worker → Analysis
  lib/player.ts            Web Audio playback on one AudioContext clock
  lib/db.ts                IndexedDB: projects (analysis + notes) and audio blobs
  components/Waveform.tsx  Canvas waveform, LUFS scale, selection, note markers, playhead
  components/Editor.tsx    Track header, transport, notes list, shortcuts
  app/page.tsx             Start screen (drop zone + recent tracks)
tests/dsp.test.ts
```

- **Analysis runs once per file** and is saved, so reopening a track is instant. Data is stored at 10 ms resolution (≈100 values/s).
- **Loudness** uses the exact BS.1770 K-weighting coefficients (same derivation as libebur128) for any sample rate. Integrated loudness is checked against ffmpeg's `ebur128` filter.
- **Colour** is relative per track: each band is normalised to its own 90th percentile, then the strongest band at each moment is fully saturated.

## Roadmap

1. ~~Single track: upload, RGB waveform, LUFS lines, timestamped notes, saved locally~~
2. Multiple stems: synced playback, mute and solo, lanes, notes tied to a stem
3. PDF export: waveform with notes on rays
4. Library: keep the last N tracks (with pinning), `.stemnotes` export and import
5. Bundled demo project, zoom, and "After hours" styling from jnsy.studio

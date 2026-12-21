# Voice sketches: build plan

Design: [../specs/2026-12-22-voice-sketches-design.md](../specs/2026-12-22-voice-sketches-design.md). Roadmap: Milestone 8 in [../../roadmap.md](../../roadmap.md).
Every task is test-first where it can be, and ends with `npm test` green (and `npm run test:e2e` for tasks that touch the browser). One commit per task on `milestone-8-voice-sketches`. Never push.

Read `CLAUDE.md` Gotchas first. Files that `npm test` imports run under Node type stripping (no constructor parameter properties, `.ts` import suffixes in `src/lib` files that tests import).

## Decisions (rulings)

- **Data shape** (in `src/lib/journal.ts`):
  `Journal.sketches?: Sketch[]` (optional, old journals have none).
  `Sketch = { id, name, bpm, bars, click: boolean, loopSeconds?: number, layers: SketchLayer[], createdAt }`. `loopSeconds` is only set (and only used) when `click` is off; the first layer sets it. With click on, loop length = `bars * 4 * 60 / bpm`.
  `SketchLayer = { id, name, volumeDb, muted, soloed, nudgeMs, createdAt, fileElsewhere?: true }`.
  Layer audio: `files` store, slot `sketch/<sketchId>/<layerId>`, mono 16-bit WAV, exactly one loop long.
- **Several sketches per journal** (Tyler's answer), each its own card. Music journals only (Asset creation section, below the asset list).
- **Own Engine instance** for sketch playback, so it never replaces what the audit has loaded. Its debug hook is `window.__stemNotesSketchEngine`, not `__stemNotesEngine`.
- **Delay correction** (pure, in `src/lib/sketchTiming.ts`): the recorder runs from the start of the count-in. The layer is the window of captured frames starting at `loopStartFrame + round((outputLatency + inputLatency) * sampleRate) + round(autoNudge)`, `loopFrames` long. Short captures are padded with silence. Per-layer `nudgeMs` is applied at playback by rotating the layer's samples inside the loop (circular shift), so it never changes the stored WAV.
- **Click off**: the first layer starts when you press record and stops when you press again (that length becomes `loopSeconds`). Later layers wait for the next loop start, then record one pass, with a visual 3-2-1 instead of clicks.
- **Sync merge**: sketches merge by id. If both sides changed the same sketch, scalar settings take the later journal's value and layers merge by id with the later side winning a clash. No "(other version)" copies, because a copy would get a new id and lose the link to its audio bytes.
- **Markdown**: a sketch is written as one asset-style line under Asset creation: `- Voice sketch chorus idea (90 BPM, 4 bars): hum bass, melody`. It re-imports as a plain asset. Audio never travels in Markdown.
- **Export/import `.journal`**: sketch audio slots already travel, because `exportJournal` packs every `files` entry for the journal. Needs a test, not new code.
- **Mic**: `getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } })`. Tracks are stopped the moment a take ends. A visible red "Recording" state while open.
- **Recorder**: AudioWorklet in `public/sketch-recorder.worklet.js` (hand-written, no build step), posting `{ frame, samples }` blocks. The service worker must precache it so it works offline.

## Tasks

1. **Mic allowed on this site only.** `next.config.ts` Permissions-Policy `microphone=(self)` (leave `camera=()` alone, mention it in the report). Playwright test: the response header has `microphone=(self)` and no longer `microphone=()`.
2. **WAV and timing maths (pure).** `src/lib/wav.ts`: `encodeWav(samples: Float32Array, sampleRate): Blob`, `decodeWavMono(buf: ArrayBuffer): { samples: Float32Array; sampleRate }`, `mixLayers(layers: { samples: Float32Array; gain: number }[]): Float32Array` (sum, clip-safe). `src/lib/sketchTiming.ts`: `loopSeconds(sketch)`, `captureWindow({ loopStartFrame, sampleRate, loopFrames, outputLatency, inputLatency })`, `rotateSamples(samples, shiftFrames)`, `nudgeFrames(nudgeMs, sampleRate)`, `beatTimes(bpm, bars, startTime)`. Tests in `tests/wav.test.ts` and `tests/sketchTiming.test.ts`: WAV round trip is exact to 16-bit, header fields, odd/empty input, rotate wraps both directions, window maths with and without latency, short capture padding.
3. **Sketch data on the journal, carried everywhere.** Types in `journal.ts`; `library.ts` (`toLibrary` marks layers `fileElsewhere`, `resolve` keeps local layers that hold their bytes); `libraryMerge.ts` (rule above); `journalMarkdown.ts` (line above). Tests: library round trip and `resolve`, merge cases (one-sided edit, layer added both sides, layer deleted vs edited, scalar clash), Markdown line, `.journal` export/import keeps layer audio slots (in `tests/journalDb.test.ts` or similar using fake-indexeddb).
4. **Recorder and player (browser code).** `public/sketch-recorder.worklet.js`; `src/lib/sketchRecorder.ts` (open mic, connect worklet, collect blocks with their frame numbers, `stop()` returns what was captured, always stops the tracks); `src/lib/sketchPlayer.ts` (wraps a second `Engine`: loads layers as lanes whose buffers are rotated by nudge, loops over `loopSeconds`, schedules click beats on the same context, exposes `loopStartFrame` for the recorder). Extend `Engine` only as needed (optional debug hook name, a way to read `ctx.baseLatency/outputLatency`). No UI yet. Verified by task 6's browser test; type-check with `npx tsc --noEmit`.
5. **Voice sketch card.** `src/components/journal/VoiceSketch.tsx`, mounted by `AssetsStage` for music journals. "Add voice sketch" creates a sketch. Card per the design: name, BPM, bars, click toggle (editable only while no layers), Record layer / Stop, Play / Stop, headphones notice before the first recording, per-layer name (tap to rename), volume, mute, solo, nudge, delete (confirm). Layers show "File is on your other device" where `fileElsewhere`. Works at 375 px wide (`phone.spec.ts` style check: no sideways scroll, controls at least 32 px). Mic denied or missing: clear message, nothing saved.
6. **A take cut short is still saved.** If the page is hidden/closed, the track ends (permission revoked, call), or the card unmounts while recording, stop and save what was captured as a layer (best effort for page close; reliable for the other cases). Test with a fake track end in Playwright.
7. **Use as draft.** Button mixes audible layers (mute/solo/volume/nudge applied) to one WAV and runs it through the existing `addDraft` path. If `journal.draft` exists, confirm first, saying the audit notes go too (same wording idea as DraftStage Replace). Disabled when nothing is audible.
8. **Playwright with the fake mic** (`tests/e2e/voiceSketch.spec.ts`; Playwright config already passes the fake-mic flags): record two layers, both exist after reload, both layer WAVs are exactly one loop long, both play lanes start on the same clock time (`__stemNotesSketchEngine`), mute/solo/delete work, Use as draft fills the draft slot. Offline: after the app is cached, offline reload still records a layer (worklet served from cache).
9. **README and `docs/` updated.** README (how to use, headphones note), `docs/spec.md` (voice sketches in scope, still out of scope: audio sync, stems export), `docs/design.md` (section plus decision log lines for the rulings above).

Tick the roadmap only for verified tasks. "Tyler tries it on his real phone" stays unticked.

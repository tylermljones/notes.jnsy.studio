# Voice sketches: design

Signed off: 2026-12-22

## Intent
Let a music journal capture a song idea by voice: hum or sing a part, loop it, then hum or sing more parts on top while hearing the earlier ones, so a rough multi-part sketch exists before anything is opened in Ableton.

Why: ideas turn up away from the studio (on a walk, in the car), usually as a melody, a bassline or a rhythm in your head. Phone voice memos catch one part at a time with no way to hear them together. This keeps the parts together, in time, inside the journal for that song.

## Goals
- Record from the mic, with the browser's permission prompt the first time.
- Looper feel: while recording, you hear every earlier layer playing in a loop.
- Every take becomes its own new layer. Nothing is ever recorded over or merged into an existing layer.
- One press of record captures one pass of the loop, then stops and saves the layer. Press again for the next one.
- Layers line up on the bar: a tempo and bar count with an optional click, and a short count-in before recording.
- Per layer: name, volume, mute, solo, delete, and a timing nudge for when it sounds early or late.
- Works with no connection (relies on Milestone 7, the offline app).
- Works on a phone at 375 px wide.

## Non-goals
- Instruments: no input meters, gain staging, tuners, stereo or high-quality recording. Voice only, mono.
- Editing inside a layer (trimming, cutting, fades), effects, or pitch correction.
- Syncing audio between devices. Layer names and settings sync like other journal text; the audio shows "File is on your other device" until audio sync exists (same as pictures).
- Exporting stems or MIDI to a DAW. A later idea, not this milestone.

## Anti-goals
- A take must never be lost: if recording stops early (phone call, tab closed, permission revoked), whatever was captured is saved as a layer.
- Layers must not drift against each other between takes. If they land in a slightly different place each time, the feature has failed even if it records.
- The mic must never be on when you aren't recording. The red recording state must be obvious.

## Constraints
- The site currently turns the mic off everywhere (`microphone=()` in `next.config.ts`). This changes to `microphone=(self)`: allowed on this site only, still blocked for embedded players.
- Phones apply call-style processing to the mic (echo cancelling, noise removal, auto volume). It mangles singing, so it's turned off. That means headphones are needed, or old layers bleed into new ones. The screen says so before the first recording.
- Storage is the browser's own (IndexedDB), like the rest of the journal.

## Approaches
- **A. Reuse the playback engine, capture raw audio on the audio clock (chosen).** The existing `Engine` already starts several lanes on one clock tick and loops them together. A small AudioWorklet (a script that runs inside the browser's audio system) records the mic sample by sample, so every take knows exactly which moment of the loop it began on. Every layer is late by the same amount, so one correction lines them all up. Costs a little more to build; mono WAV is about 3 MB a minute.
- **B. The browser's built-in recorder (MediaRecorder).** Quicker and smaller files, but it doesn't report exactly when it started, so each take is late by a slightly different amount. Stacked vocals would need nudging by ear every time. Rejected.
- **C. A separate new looper.** Redoes timing work the engine already has. Rejected.

Tyler picked A.

## What you see
In a music journal's Asset creation section, a "Voice sketch" card:

```
Voice sketch: chorus idea              90 BPM · 4 bars · click ●
[ ● Record layer ]   [ ▶ Play ]                    🎧 Use headphones

  1 hum bass        ━━━━━━━━━━━━━━  vol ▬▬▬▬  M  S  nudge 0 ms  🗑
  2 melody          ━━━━━━━━━━━━━━  vol ▬▬▬▬  M  S  nudge 0 ms  🗑
  3 harmony high    ━━━━━━━━━━━━━━  vol ▬▬▬   M  S  nudge +10   🗑

[ Use as draft ]
```

- Record: one bar of count-in clicks, then it records one loop pass while playing every layer, then saves a new layer named "Layer N" (rename by tapping).
- Tempo and bar count can be changed only while the sketch has no layers, since changing them later would break the alignment.
- Click off: the first layer sets the loop length by how long you record it (press record to start and again to stop). Later layers follow that length.
- "Use as draft" mixes the audible layers to one file and puts it in the Assemble draft slot, so the audit tools work on it. If a draft is already there, it asks before replacing it.

## How it works (decided)
- Playback: the existing `Engine` (`src/lib/engine.ts`) with one lane per layer and the loop set to the sketch length.
- Recording: an AudioWorklet captures mono samples and the exact clock time of the first one. The layer's start is that time minus the delay correction, mapped onto the loop.
- Delay correction: an automatic estimate from what the browser reports (`baseLatency`, `outputLatency`, and the input's latency), plus the per-layer nudge. A tap-along calibration only if the estimate turns out poor on Tyler's iPhone.
- Mic: `getUserMedia` with `echoCancellation`, `noiseSuppression` and `autoGainControl` off. The stream is stopped as soon as each take ends.
- Storage: each layer's audio is a mono 16-bit WAV in the existing `files` store (slot `sketch/<sketchId>/<layerId>`). The sketch's settings and layer list live on the journal as text, so they export, import, back up and sync like the rest.

## Left to the builder
- Exact data shape on the journal, and the database/import changes it needs (old journals simply have no sketches).
- How the Markdown export lists a sketch (one line per layer is fine).
- Default tempo (90 BPM) and length (4 bars) can be changed if something else feels better in testing.
- Unit tests for the timing maths (start time → position in the loop, with correction and nudge) and the WAV encoding. Playwright with a fake mic for record → new layer → loops with the others.

## Open
- One sketch per journal, or several (for example verse and chorus ideas)? Design assumes several, each its own card.

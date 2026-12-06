# Learning journal

## 2026-12-05 · Phase 2: stems

**What we built.** Stem Notes went from one track to a stem session. You can drop in a folder of up to 16 stems. They play back locked together, with mute, solo and volume on each one. Every stem gets its own waveform lane under a mix lane, and notes can belong to a stem or to the whole mix. Old Phase 1 projects upgrade themselves into one-stem sessions without losing notes.

**How the stems stay in sync.** The browser's audio system has its own very precise clock. Instead of pressing "play" on each stem one after another (which would let them drift by a few milliseconds), we tell every stem to start at the exact same future moment on that clock, 50 ms from now. It's like a conductor counting everyone in, rather than each player starting when they're ready.

**What went wrong, and how we fixed it.**

- *Stem colours washed out.* The spec coloured each stem against its own levels. On a bass stem, the tiny bit of treble got boosted to match the bass, so the lane turned white instead of red. Colouring stems against the mix's levels fixed it: bass reads red, hats read blue.
- *"hats" was guessed as "other".* The keyword list had "hat", and matching is whole-word so "bassoon" doesn't count as bass. That also stopped "hats" matching. We now allow a plain plural (hats, kicks, vocals).
- *A browser test failed for the right reason.* The test said the kick should be stereo, but the fake kick I generated had identical left and right channels, so the app correctly stored it as mono. The bug was in the test data, not the app.
- *Lanes were 5 px out of line.* The stem area used a thin scrollbar while the mix lane reserved room for a normal one. Making them match lined everything up.

**New concepts.**

- *Database migration:* when the shape of saved data changes, the app upgrades old data in place the first time it opens, instead of throwing it away. Like re-filing an old cabinet into new folders.
- *Worker pool:* a few background helpers that measure loudness so the page doesn't freeze. Reusing them is like keeping the same crew on site rather than hiring a new person for every job.
- *Gain ramp:* switching a stem off instantly makes a click, so mute and solo fade over about 5 milliseconds. Too fast to hear as a fade, slow enough to avoid the click.
- *End-to-end (browser) test:* a script that opens the real app in a browser, drops in generated audio files and clicks around, checking everything works together.

**Screenshot moment.** Take one (Win + Shift + S) of the editor with a few stems loaded. It should show the mix lane on top, the coloured stem lanes with their M / S buttons and kind chips, and a note pinned to one stem.

## 2026-12-06 · README for visitors

Tyler asked for the README to be written for developers and hiring managers. The facts were already right, so it was mostly reshaped: it now leads with the problem (vague mix feedback) and the outcome, then the engineering behind it: trustworthy loudness, sample-locked playback, work kept off the main thread, colour that means something. The setup-only deploy steps came out. Sharing and export work sits on an unmerged branch, so it isn't described yet.

## 2026-12-06 · A way back home

A small "← jnsy.studio" link now sits above the Stem Notes title on the start screen, so visitors who arrive from the portfolio can get back. It was first made on the Phase 2 branch after that branch had already been merged, so it never reached the live site; it was copied onto a fresh branch from main instead.

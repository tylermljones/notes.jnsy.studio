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

## 2026-12-05 · Phase 3a: getting notes out

**What we built.** Notes can now leave the browser. A "Share & export" panel in the editor makes a share link, a `.stemnotes` file, a plain-text list for email, and a MIDI file of markers for the DAW. Opening a link or file shows the notes waiting on the start screen, offers the matching saved session, or adds them when you drop in the same stems. A reply with notes ticked off updates them without doubling anything up.

**How a link carries notes with no server.** Everything after the `#` in a web address stays in the browser; it's never sent to the website. So the notes are written out as text, squashed with the browser's built-in compression, and tucked after the `#`. It's like writing the message on the envelope instead of posting a letter: nothing has to be stored anywhere in between.

**Why the markers ask for a tempo.** MIDI files measure time in beats, not seconds. If the file says 120 bpm and your project is at 92, a DAW that keeps its own tempo would put every marker in the wrong place. Asking for the project tempo makes the beats line up with the seconds the notes were made at.

**What went wrong, and how we fixed it.**

- *Typing "100" as the tempo reset every solo.* The editor's shortcuts listened for keys everywhere except text boxes, and `0` means "unmute and unsolo all". Number boxes now count as typing too.
- *The browser test "lost" the reply file.* Test downloads are deleted when their browser window closes, and the test closed it first. The test now reads the file straight away.
- *The test ticked the wrong box.* "Leave out notes marked done" also contains the word "done". The test now asks for the box named exactly "Done".
- *Already broken before this work:* the Phase 1 upgrade browser test fails here on a 404 (a missing file request) even on the untouched code. Worth a look separately.

**New concepts.**

- *URL fragment:* the part of a link after `#`. Browsers keep it to themselves, which is why it can carry private notes.
- *File format version:* a number inside the file saying which layout it uses, so future tools (like the DAW plugin) can tell what they're reading.
- *Merge by id:* every note has a permanent random name, so the app can tell "a note I already have" from "a new note", whichever way it came in.

**Screenshot moment.** Open a session with a few notes, click Share & export, then Copy link. Take one (Win + Shift + S) of the panel with the link showing.

## 2026-12-06 · README for visitors

Tyler asked for the README to be written for developers and hiring managers. The facts were already right, so it was mostly reshaped: it now leads with the problem (vague mix feedback) and the outcome, then the engineering behind it: trustworthy loudness, sample-locked playback, work kept off the main thread, colour that means something. The setup-only deploy steps came out. Sharing and export work sits on an unmerged branch, so it isn't described yet.

## 2026-12-06 · A way back home

A small "← jnsy.studio" link now sits above the Stem Notes title on the start screen, so visitors who arrive from the portfolio can get back. It was first made on the Phase 2 branch after that branch had already been merged, so it never reached the live site; it was copied onto a fresh branch from main instead.

## 2026-12-06 · Sharing, brought up to date

The Phase 3a sharing work had sat on its own branch since it was built, with no pull request. It was brought up to date with main: the only clashes were the README (rewritten in the meantime) and this journal, both text. The sharing section was written back into the new README.

All 39 unit tests and all 4 browser tests pass, including the Phase 1 upgrade test that the earlier entry said was failing. It passes on the original, untouched branch too, so the earlier failure most likely came from that session's machine (for example something else already using the test server's port) rather than the code. That's a guess: it couldn't be reproduced.

Tried by hand as well: two stems loaded, a note added, a share link made (when the clipboard was blocked it showed the link to copy instead), and opening the link offered the matching saved session and recognised the note it already had.

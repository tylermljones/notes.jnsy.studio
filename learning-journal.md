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

## 2026-12-06 · Phase 3b: listening tools

**What we built.** Drag a range and press L to loop it. Zoom in with = and -, or Ctrl + scroll at the mouse, and scroll along with Shift + scroll or the strip under the ruler. Add a reference track and press R to flip between it and your mix, with the reference turned down (or up) to the same loudness. And a search box for notes. We also fixed the old browser test that had been failing.

**Looping without drift.** Each stem is its own player. If we restarted them ourselves at the end of the loop, any tiny delay would knock them out of line. Instead every player gets the same loop points and the same start moment, and the browser's audio system does the wrapping, sample by sample. Like a choir all told "back to bar 9" at once, rather than each singer being tapped on the shoulder.

**Why match loudness.** Louder almost always sounds better to our ears, so comparing against a mastered commercial track is unfair unless they're equally loud. We already measure the mix's integrated loudness, so we measure the reference the same way and turn it by the difference. Both players run all the time, so switching is a 5 ms fade, not a restart.

**Zoom is just drawing.** The loudness and colour data was saved at 100 values a second when the stems were imported. Zooming just draws a smaller slice of it across the same width, so it's instant. That's also why the closest zoom stops at 3 seconds: any closer and each value would be a wide block.

**What went wrong, and how we fixed it.**

- *The old failing test.* (The entry above guessed at the cause; this pinned it down.) When the test opened the app's icon file directly, Chrome asked for a `favicon.ico` by itself, the site doesn't have one, and that counted as an error. It was the browser's own request, not the app's, so the tests now ignore just that one.
- *A test clicked thin air.* The new reference row made the page a little taller, so after typing a note the page had scrolled and the mix lane was off-screen. The test now scrolls it back into view first, like a person would.
- *The first ruler label was off when zoomed.* It was styled to sit flush left because it used to always be 0:00 at the edge. Now only a label actually at the edge does that.

**New concepts.**

- *Native looping:* asking the audio system itself to repeat a section, so the timing is exact.
- *Gain staging for A/B:* two signals always playing, with only their volume switched, so the switch is instant and click-free.
- *Viewport (view window):* the slice of the timeline on screen. Everything converts time to position through it.

**Screenshot moment.** Zoom in, drag a range and press L, add a reference and press R. Take one (Win + Shift + S) showing the gold loop band and the "listening to the reference" label.

## 2026-12-06 · Live links (web side)

**What we built.** A third way to share notes: a live link. Start one from Share & export, send it, and both people's sessions stay in step. Add, edit, tick off or delete a note on one side and it shows on the other within seconds. A small pill in the header says "Live · synced". Stop sharing ends it for everyone, and everyone keeps their notes. This is the first time Stem Notes has a server at all, so the main design job was keeping the promise that we can't read anyone's notes.

**How the server stays blind.** The link carries a secret key after the `#`, the part browsers never send to a website. From that one key, each browser works out three things: a room number (where the server files the notes), a password for changing them, and the lock itself. Notes are locked in the browser before they're sent, so the server only ever holds a scrambled blob plus a version number. It's like a storage unit company: they know which unit is yours and that you have the right key card, but they've never seen inside the box.

**How two people's edits don't clash.** Every save says "I built this on version 7". If someone else already saved version 8, the server says no, and the browser fetches the newer copy, merges, and tries again. Merging compares three copies: mine, theirs, and the last one we both agreed on. That middle copy is what lets it tell "you deleted this" from "I added this", which a simple two-way merge can't.

**What went wrong, and how we fixed it.**

- *Each person's stems have different ids.* Every import gives stems random ids, so "the vox stem" isn't the same id on two computers. Notes are now translated by stem name on the way in and out, and a note on a stem you don't have shows on your mix but keeps its real stem for everyone else.
- *A harmless error in the browser console.* Checking a brand new live link (or a stopped one) returned "not found", which browsers log as an error. The server now answers "empty" instead, which is the honest answer anyway.

**New concepts.**

- *End-to-end encryption:* data is locked on your device and only unlocked on the other person's, so the middleman (our server) can't read it.
- *Optimistic concurrency:* let everyone save freely, but refuse a save that was based on an out-of-date copy. Cheaper than making people take turns.
- *Test vectors:* fixed inputs with known correct outputs. The plugin will use the same ones to prove its C++ locking matches the website's exactly.

**Your step.** Live links need a small database on Vercel before they work on the real site (instructions in the chat). Until then everything else works as before, and starting a live link just shows "Live links aren't set up on this server yet".

## 2026-12-13 · The creative process journal

**What we built.** Stem Notes became a creative process journal. A project is now one long page with every stage on it in order: Brief, then 1 Taste shopping, 2 Asset creation, 3 Assemble draft, 4 Critical audit, 5 Tighten up and 6 Release and reflect. A list down the left jumps to each section. It's all saved in the browser, so anyone can use it without an account. For music the audit is the old waveform and timestamped notes. For software, visual and other work the audit is a plain list of notes, and you said you'd find another way for software later.

**What went away.** Stem lanes, per-stem mute and solo, and folder import. Old multi-stem sessions still open, but they play as one combined mix. Live links, share links, `.stemnotes` files and the Stem Notes Inbox plugin were left alone on purpose, because the plugin depends on them.

**Decisions worth knowing.**

- *The final version is stored by itself.* If it lived inside the draft's audio session, replacing the draft would delete it. So the final sits in its own slot, and Release matches its loudness to the draft each time you open the page (a few seconds of work).
- *Replacing a draft keeps the old one until the new one is in.* If the new file fails or you cancel, nothing is lost.
- *Shortcuts only work once you click the audit.* On a long page, Space would otherwise stop you scrolling.
- *Backups are one `.journal` file.* A big journal can hold hours of audio, so the file is built from pieces rather than one giant block of text.

**What went wrong, and how we fixed it.**

- *The first mood board links could have run any code.* A link like `javascript:...` is a web address that runs code when clicked. We only accept `http` and `https`, and test that the others are refused.
- *Plain `new AudioContext()` broke the build.* The server tried to prepare the start page and the audio engine doesn't exist there. The engine is now only created when something actually needs it.

**New concepts.**

- *IndexedDB:* a database built into the browser. It holds your journals and files on your own computer.
- *Object URL:* a temporary address the browser makes so an image you stored can be shown on the page.
- *Container file:* a file that holds a description plus several other files, like a zip but simpler.

**Your step.** Open a journal, work it from brief to release, and tell me what feels clumsy. The look is untouched from Stem Notes, so the new pages are the part to judge. I can't see or hear the page, so spacing and colour are your call.

## 2026-12-14 · Players and previews on the mood board

**What we built.** Links on the mood board and release board now show what they point to. YouTube, Vimeo, Spotify, SoundCloud and Figma links turn into a card with a thumbnail and a play button, and the player opens in place when you click. Any other link gets the page's title, site name and preview picture. You can also drop audio files and PDFs onto either board. Audio plays in a small player, and PDFs show in a viewer with an "open in a new tab" link.

**Why it needed a server.** A browser won't let one website read another's page. So when you add a link, our own server fetches the page's title and picture (the "preview"), and the picture is then stored in your browser like any image you drop in. The link appears straight away, and the preview fills in a moment later. If a site refuses, the link stays a plain link.

**What went wrong, and how we fixed it.**

- *A fetch-anything route is risky.* Someone could ask it to fetch addresses inside our own network. That's called SSRF (making a server request things on the attacker's behalf). The route only fetches public web addresses on normal ports, checks every address a name resolves to at the moment it connects, re-checks every redirect, and caps time and size. Tests cover the blocked address ranges.
- *YouTube returned nothing.* Its pages don't carry preview tags for outside visitors. YouTube has an official lookup for this (oEmbed: a standard way to ask a site for a link's title and picture), so we use that.
- *Bandcamp turned our server away.* It served a "Client Challenge" bot check instead of the page. We didn't try to dodge it. Bandcamp links work as plain links, and the player will appear whenever Bandcamp does let the page through.
- *The security policy blocked every player.* The site only allowed frames from itself. We added the five player hosts to the policy and nothing else.
- *Cheap trick avoided for PDFs.* A backup file could claim a stored file is a web page. PDFs are always re-labelled as PDFs before they're shown.

**New concepts.**

- *iframe:* a window on a page that shows another page inside it.
- *CSP (Content Security Policy):* a list the browser enforces of where a page may load things from.
- *Referrer:* the "I came from this site" hint browsers send. YouTube refuses to play if it gets none, so the player frames send a minimal one.

**Your step.** Paste a few links you really use and see which ones preview well. I haven't seen Pinterest pins with a real pin address, Figma with a real file, or Bandcamp working, so those are worth trying. Take a screenshot (Win + Shift + S) of a mood board showing a few players and thumbnails.

## 2026-12-14 · Pinterest board cards

**What we built.** A Pinterest board link now shows a collage card like Pinterest's own: one big picture on the left, a stack of smaller ones on the right, then the board's name and pin count. Single pins and other links work as before.

**How it works.** Every public board has a feed (the board address with `.rss` on the end, a standard format sites use to list recent items). The server reads that feed, takes the pictures of the four most recent pins, and the browser joins them into one image on a canvas (a hidden drawing surface) and stores it like any other preview picture. The pin count comes from the board page itself.

**What went wrong, and how we fixed it.**

- *Board links showed nothing at all at first.* Pinterest's preview tags sit about 1.4 MB into a 1.5 MB page, and we only read the first 512 KB. The limit is now 2.5 MB.
- *My first feed reader found no pictures.* The feed hides its HTML inside escaped text (`&lt;img` instead of `<img`), so the pattern never matched. A unit test caught it before it shipped.
- *One undecodable picture could have sunk the whole collage.* Pictures that won't load are now left out, and the collage is built from the rest.

**Limits worth knowing.** The collage shows the four newest pins, not the board's chosen cover. The feed is unofficial, so Pinterest could change it, and private boards have none. When that happens the card falls back to the page's single thumbnail.

**New concepts.**

- *RSS feed:* a public list of a site's recent items, meant for programs to read.
- *Canvas:* a drawing area in the browser that code can paint pictures onto, then save as an image.

**Your step.** Try a few of your own boards, including a private one, and take a screenshot (Win + Shift + S) of the board cards next to each other.

## 2026-12-15 · Journals in Markdown

**What we built.** A plain-text way into a journal. Write a `.md` file with headings that match the sections (Brief, Taste shopping, and so on), choose Import a journal, and each part lands in the right place as a new journal. Each journal also has a Download as Markdown button that writes the same format.

**Why.** Journals only live in your browser, so Claude can't reach them. A `.journal` file is a binary bundle, no good for writing by hand. Markdown is text Claude can write straight into a chat, so you can draft entries with Claude and drop them in.

**What went wrong.** Nothing broke, but my own browser test failed once because I counted the wrong line number in the sample file. The app's answer was right. The test was wrong.

**Decisions.** Import always makes a new journal and never edits an existing one, the same as `.journal` import. Anything the importer can't place is listed with its line number instead of being dropped.

**New concepts.**

- *Front matter:* a small block at the top of a Markdown file, between two `---` lines, that holds settings like the journal's name and type.
- *Round trip:* exporting something and importing it back gives you the same thing. A test checks that here.

**Your step.** Import a sample file and take a screenshot (Win + Shift + S) of the journal list, showing the new journal and the list of lines that couldn't be placed.

## 2026-12-21 · Project groups on the start screen

**What we built.** Journals can now sit in named groups (like a "Stillness" group). You can drag journals into groups, drag groups into your own order, or use a Group dropdown on each row. Deleting a group keeps its journals.

**Why.** One flat list gets long, and the journals behind one project should read as a set.

**What went wrong.** Dragging with the keyboard did nothing at first. The library picks its next stop by itself, and with big group boxes around the small journal rows it picked wrong ones. We wrote our own up and down stepping that only visits things the dragged item can drop on.

**Decisions.** Order is one number per item in its list, rewritten in a single save on each drop, so a refresh never shows a half-finished move. Moving a journal does not change its "last worked on" date. Imported files lose any group they came with.

**New concepts.**

- *Transaction:* a set of database changes that all happen or none do.
- *Drag handle:* a small grip you drag by, so the rest of the row still scrolls and clicks normally on a phone.

**Your step.** Make a group, drag a journal into it and take a screenshot (Win + Shift + S) of the start screen showing the group and Ungrouped.

# Journal sync: spec

Signed off: 2026-12-21

## What it does

Write in your journals on your phone, then pick them up on your computer at home (and the other way round), with no account.

Today journals live in one browser's own storage, so a phone and a computer can't see each other's. This adds a private sync link for your whole journal library. Open the link once on a second device and the two stay in step.

## Who it's for

Tyler first. Anyone else using the app is welcome to it, but nothing here is built around a second user.

## How it should feel

- On the computer: press "Sync my journals" and get a private link (and a QR code to scan with the phone).
- On the phone: open the link. Your journals appear. From then on, writing on either device shows up on the other within a few seconds.
- Nothing to sign into. The link is the key, so it's treated like a password and the app says so.
- Works offline for writing, including opening the app with no connection once it has loaded once (see Milestone 7 in [design.md](design.md)). Changes send when you're back online.
- Never loses work. If both devices edit the same text, both versions are kept.

## Decisions to sign off

1. **One link for the whole library**, not one per journal. A new journal started on the phone must reach the computer without setting anything up again.
2. **Text, plus smaller copies of pictures.** Names, briefs, notes, links, asset lists, audit notes, reflections, groups and ordering sync. Pictures sync as shrunk, encrypted copies (Milestone 6), so the other device can show them. Originals, audio, video, PDFs and other files stay on the device they were added on (they're too heavy for a phone connection and the server's size limit). A synced item with no copy to show says "File is on your other device" or shows a placeholder.
3. **Reuse the existing live link design.** The key sits after the `#`, the server only holds an encrypted copy, and it can't read your journals. The current code only carries audio notes, so the sync part needs generalising to carry journals.
4. **Encrypted, in the Redis we already use.** No new database and no login. The server holds only a scrambled copy.
5. **Journal sync never expires and has a bigger size cap.** Audio-note links keep their 90 days and 256 KB. Journal rooms stay until you stop sync, and the cap is raised (to about 2 MB of encrypted text, which is about 1.5 MB of journal text) so a text library fits.
6. **Same-text edits keep both.** If both devices change the same text field before syncing, the later one wins in place and the other is saved in a clearly marked "Other version" block under it. No silent overwrites.
7. **Deletes are safe.** A journal deleted on one device and edited on the other comes back (same rule as audio notes today).

## Voice sketches (Milestone 8)

In scope: music journals get "Voice sketches" in Asset creation. Hum or sing a part, loop it, and layer more parts on top while hearing the earlier ones. A journal can hold several sketches, and every take is its own layer. The microphone is used only while recording, it works offline. Each sketch is one section of the song (Verse, Chorus) with its own notes. The full intent, goals and anti-goals are in [the voice sketches design](superpowers/specs/2026-12-22-voice-sketches-design.md). How it is built is in [design.md](design.md).

Sketch names, settings and layer names sync like other journal text. The layer audio stays on the device that recorded it, like other files.

## Look (Milestone 9)

The app should feel like part of jnsy.studio, in the style of [this preview of the site](https://jnsy-studio-r11tm06ss-tylermljones-projects.vercel.app/) (needs a Vercel login): warm paper, a blue header, square corners and thin dividers. It is a new skin only. Layouts and behaviour stay as they are, and the site's intro animation, scan lines and blur are left out. The app becomes light only. How it is built is in [design.md](design.md).

## Out of scope

- Accounts, sign-in, or sharing a journal with other people.
- Syncing audio, video or PDFs, including voice sketch audio. Full-size original pictures don't sync either, only the smaller copies.
- Exporting voice sketch stems or MIDI to a DAW, and editing inside a layer (trimming, fades, effects, pitch correction).
- Syncing into the jnsy.studio `learning-journal.md` or blog posts. That's a separate project.
- Notifications, search, or editing history.

## How we'll know it works

- Unit tests: library merge keeps both versions on a same-field clash, takes one-sided edits, brings back a deleted-but-edited journal, and ignores files. Encryption round-trips, and the live test vectors still pass.
- Browser test (Playwright, two browsers on one link): create a journal in one, see it in the other; edit the same brief in both while offline, reconnect, and see both versions kept.
- Server test: the server only ever stores the room id, a token hash, a version and an encrypted blob. Library sizes over the limit are refused cleanly with a message, not lost.
- Pictures: unit and browser tests show a smaller copy on the second device, only encrypted bytes leaving the first, and Stop sync removing them. Then a check on a real phone with a real Blob store on the live site, because the tests use an in-memory store.
- By hand on Tyler's real phone: scan the QR code, see the journals, add an entry on the phone, see it on the home computer within about ten seconds.
- The journal page is comfortable to write in on a phone-sized screen (checked at 375 px wide). Phone layout fixes needed for that are in scope.

## Risks and open questions

- **Size limit.** The cap is our own setting, not Redis's. At about 2 MB a text-only library should fit for a long time. We'll measure real journals first. If one ever doesn't fit, the app says so clearly rather than failing quietly.
- **Link safety.** Anyone with the link can read and change the journals. Stopping sync deletes the server copy. With no expiry, a lost link means an unreadable copy sitting on the server, so "stop sync" must be easy to find.
- **QR code.** Showing one probably needs a small library, which counts as a new dependency. Fallback is "copy link and send it to yourself".
- **Existing live links** for audio notes must keep working unchanged.

# Journal sync: roadmap

Signed off: 2026-12-21

Spec: [spec.md](spec.md). Design: [design.md](design.md).

Tick a task only once it's verified, and write how.

## Milestone 1: the library document and merge (pure code, no screens)

- [ ] Ask Tyler for one exported `.journal` file of a real, busy journal, and check its text size against the 2 MB cap
- [x] Library document: journals and groups to JSON and back, files replaced by a marker, with tests (8 tests in `tests/library.test.ts`, 2026-12-21)
- [x] Merge: one-sided edits, deletions, deleted-but-edited, list items by id, with tests (`tests/libraryMerge.test.ts`, 21 tests, 2026-12-21)
- [x] Merge: same free-text field edited on both sides keeps both, with tests (same file, 2026-12-21)
- [x] `#sync=` keys and encryption, and a test that a sync key can't open an audio room (4 new tests in `tests/live.test.ts`, live vectors unchanged, 2026-12-21)

## Milestone 2: server

- [x] Server size cap and expiry become settings; audio rooms unchanged (original 3 live server tests and all 135 others pass, plus the real-Redis test against Redis 7 in Docker, 2026-12-21)
- [x] `/api/sync/[room]` route with journal settings and no expiry (`src/app/api/sync/[room]/route.ts`; `tsc --noEmit` clean; Redis TTL is -1 for sync rooms, 2026-12-21)
- [x] Server tests: oversize is refused with a clear message, no expiry, wrong token refused (`sync server:` test in `tests/liveServer.test.ts`, memory and real Redis, 2026-12-21)

## Milestone 3: syncing in the browser

- [x] `syncState` store and database migration (v4 to v5 upgrade test and round-trip test in `tests/db.test.ts`; existing db tests pass, 2026-12-22)
- [x] Sync loop: fetch, merge, save, send, retry, offline (`tests/librarySync.test.ts`, fake server on the real server logic; includes failed upload, 409, offline, too big, stopped room, 2026-12-22)
- [x] Journal edits trigger a send; remote changes show without a refresh (`useLibrarySync`, `useJournal`, `JournalList`; checked by the two-browser test, 2026-12-22)
- [x] Playwright, two browsers: a journal made in one appears in the other (`tests/e2e/sync.spec.ts` test 1, server only sees ciphertext; full suite 42 pass, 2026-12-22)
- [x] Playwright: same brief edited offline in both, reconnect, both versions kept (`tests/e2e/sync.spec.ts` test 2, exactly one "Other version" per device, 2026-12-22)

## Milestone 4: the screen

- [x] Sync menu on the start screen: turn on, copy link, status, stop sync (deletes the server copy) (`SyncMenu.tsx`; `tests/e2e/syncMenu.spec.ts` test 1 turns on, copies the link, stops, and checks the other device is told; `tests/syncLink.test.ts`; 2026-12-22)
- [x] Open a `#sync=` link on a fresh device: confirm before joining, then journals appear (e2e tests 1 to 3: nothing fetched before Join, journals appear after, 'Not now' sends nothing, a stopped link is refused; 2026-12-22)
- [x] "File is on your other device" placeholder (asset, taste board and draft; asset case checked in e2e test 1; the audit and board cases were only read and type-checked, not seen on screen; 2026-12-22)
- [x] README and `docs/` updated to match (README Journal sync section and layout, design.md screen row and decision; 2026-12-22)

## Milestone 5: phone

- [x] Journal page comfortable to write in at 375 px wide (fixes included) (`tests/e2e/phone.spec.ts`: no sideways scroll, name field visible, all controls at least 32 px; full suite 46 pass, `npm test` 167 pass; screenshots looked at; 2026-12-22)
- [x] Tyler tries it on his real phone: add an entry, see it at home within about ten seconds (Tyler tried it on his phone and said it works well, 2026-12-22)
- [x] QR code next to the sync link, using the small `qrcode-generator` library (Tyler approved, 2026-12-22). Checked: `tests/qrCode.test.ts` (3 tests), a throwaway reader decoded the code back to the exact link, e2e shows it on and removes it on stop, screenshot looked at. Scanning with a real phone camera is still to do
- [x] Join box for the installed app: paste a link or scan a QR code with the camera, both feeding the existing confirm panel; adds `jsqr` (Tyler asked for camera scan, 2026-12-22). Checked: `tests/qrScan.test.ts` (a generated code reads back to the exact link), `tests/syncLink.test.ts`, 2 new e2e tests (paste, bad link, camera opens with a fake camera, box gone once synced); `npm test` 182 pass, `npm run test:e2e` 56 pass. Scanning a real code with a real phone camera is still to do

## Milestone 6: pictures

[Design](design.md#milestone-6-pictures) signed off 2026-12-22.

- [x] Design: where encrypted pictures are stored, size and cost check, how the sync key protects them (design section in `docs/design.md`, approved by Tyler 2026-12-22)
- [x] Shrink and encrypt a picture on the device, upload it, with tests (`tests/pictures.test.ts`, `tests/pictureSync.test.ts`, `tests/pictureServer.test.ts`; `npm test` 291 pass, 3 real-Redis tests skipped on the last run; in-memory picture store, 2026-12-22)
- [x] Other device downloads, decrypts and shows it instead of "File is on your other device" (`tests/e2e/pictures.spec.ts`, two browsers, second-device screenshot looked at; `npm run test:e2e` 77 pass, 2026-12-22)
- [x] Stopping sync also deletes the stored pictures (`tests/pictureServer.test.ts` and `tests/e2e/pictures.spec.ts`, in-memory store, 2026-12-22)
- [ ] Tyler creates a private Blob store in Vercel, then checks on his real phone that pictures appear and go when sync stops (nothing has run against the real store yet)

## Milestone 7: installable app that opens offline

Built and tested; waiting on the real-phone check. Design signed off 2026-12-22. This makes the app installable on a phone or computer and lets it open with no connection at all. Journals already live on the device, so once the page itself is cached, writing works offline.

- [x] Design: what gets cached (pages, scripts, fonts, analysis workers), how a new version replaces the old one without losing unsaved work, what shows offline for things that need the internet (pasted video players, sync, live links), and whether to hand-write the service worker or add a dependency (Tyler to approve any new dependency) (design section in `docs/design.md`, approved by Tyler 2026-12-22)
- [x] App manifest and icons: installs from Chrome on Windows and Android, and Safari on iPhone ("Add to Home Screen"), with the right name, icon and colours (manifest and icon files served and checked in `tests/e2e/offline.spec.ts`, icons looked at; whether Chrome and iPhone actually offer install is part of the real-phone check below; 2026-12-22)
- [x] Service worker caches the app; works with the existing security headers (CSP) (`tests/swBuild.test.ts` 6 tests, and the offline e2e tests run with the unchanged CSP; 2026-12-22)
- [x] Update flow: a "New version ready, reload" prompt instead of silently swapping mid-session (e2e: banner appears, page doesn't reload by itself, Reload swaps; a second open tab is told to reload; 2026-12-22)
- [x] Offline states: clear messages for sync and pasted players when there's no connection (e2e checks both; live links keep their existing "Live · offline" header status, no new message was added; 2026-12-22)
- [x] Playwright: load once, go offline, reload, open a journal, add an entry, and it's still there after going back online (`tests/e2e/offline.spec.ts`, 7 tests; full suite 54 pass, `npm test` 173 pass; 2026-12-22)
- [ ] Tyler installs it on his real phone, turns on flight mode, opens it and writes an entry
- [x] README and `docs/` updated to match (README "Install and use offline" and layout, spec, design.md Milestone 7 section and decision; 2026-12-22)

## Milestone 8: voice sketches for music journals (after Milestone 7)

Built and tested; waiting on the real-phone check. Design: [2026-12-22-voice-sketches-design.md](superpowers/specs/2026-12-22-voice-sketches-design.md), signed off by Tyler 2026-12-22 (several sketches per journal). Hum or sing a part, loop it, and layer more parts on top while hearing the earlier ones. Every take is its own layer.

- [x] Mic allowed on this site only (`microphone=(self)`), with the browser's permission prompt and phone voice processing turned off (header test in `tests/e2e/voiceSketch.spec.ts`; fake-mic recording prompts and turns processing off in `sketchRecorder.ts`; 2026-12-22)
- [x] Recording on the audio clock (AudioWorklet), saved as mono WAV, with tests for the WAV encoding (`tests/wav.test.ts` 7 tests; a throwaway Chromium check recorded the fake mic through the worklet; 2026-12-22)
- [x] Timing maths: start time to position in the loop, delay correction, with tests (`tests/sketchTiming.test.ts`, includes two alignment tests: different loop starts and block sizes give identical samples; 2026-12-22)
- [x] Sketch settings and layers stored on the journal; export, import, Markdown and sync carry them (audio shows "File is on your other device" elsewhere) (merge, library, Markdown, `.journal` pack tests, and setup-lock rule on sync; 2026-12-22)
- [x] Voice sketch card in Asset creation: tempo, bars, click, count-in, record one pass, layers with volume, mute, solo and delete (`tests/e2e/voiceSketch.spec.ts`: record, reload, mute, solo, delete, click toggle, count-in countdown, Stop in count-in saves nothing, 375 px check; not yet looked at by eye; 2026-12-22)
- [x] A take cut short (call, tab closed, permission revoked) is still saved (e2e: mic ends, page hidden, leaving the journal; closing the tab outright is best effort; 2026-12-22)
- [x] Rework after first try: bar-based loop length, click toggle any time, no nudge, no "Use as draft", notes box, new card copies tempo, reorder cards (e2e: `voiceSketch.spec.ts` click toggle, notes, reorder, no nudge or draft button; `npm test`; 2026-12-22)
- [x] Playwright with a fake mic: record two layers, both loop together in time (e2e: two layers exactly one loop long and non-silent, lanes start on one clock time, mic tracks all ended, offline recording works; full suite 70 pass, `npm test` 243 pass; 2026-12-22)
- [ ] Tyler tries it on his real phone with headphones: three layers line up by ear, and offline works
- [x] README and `docs/` updated to match (README Voice sketches section, spec, design.md Milestone 8 section and decisions; 2026-12-22)

## Milestone 9: jnsy.studio skin

Design: [design.md](design.md). Each task is checked with `npm test`, the browser tests, and screenshots on desktop and at 375 px.

- [x] Colours, fonts and square corners; dark theme removed (`skin.spec.ts` dark-mode device and offline fonts tests; 2026-12-23)
- [x] Blue header bar and `01:01` labels (`skin.spec.ts` bar, focus ring, label and file-drop tests; 2026-12-23)
- [x] Editor, waveform and voice sketch panels (reviewer viewed the standalone editor and a voice sketch at 1280 and 375 px; not the audio panel inside the audit step; 2026-12-23)
- [x] App icon, browser bar and splash colours (`offline.spec.ts` manifest colours; 512 and maskable icons viewed; 2026-12-23)
- [x] README updated (layout list mentions `SiteBar`; 2026-12-23)
- [ ] Tyler looks it over on laptop and phone


## Storage limits (security check, 2026-12-25)

- [x] Ceilings on new rooms and total pictures (`tests/liveServer.test.ts`, `tests/pictureServer.test.ts`; `npm test` 302 pass, 4 skipped; reviewed by a fresh agent and its three bugs fixed with a test each; `npm run test:e2e` 87 pass; in-memory store only; 2026-12-25)
- [x] The same limits checked against a real Redis (`npm test` with `REDIS_TEST_URL` set to a local `redis:7-alpine`: 306 pass, none skipped; not the hosted database; 2026-12-25)

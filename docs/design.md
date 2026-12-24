# Journal sync: design

Signed off: 2026-12-21

Spec: [spec.md](spec.md).

## The idea

Reuse the live link machinery (secret key in the `#`, encrypted blob in Redis, version check on every write) but carry the whole journal library instead of one audio session's notes. The server stays blind.

## Main parts

| Part | Where | Job |
| --- | --- | --- |
| Library document | `src/lib/library.ts` (new, pure) | Turns all journals and groups into one text-only JSON document, and back. Files are replaced by a "file is elsewhere" marker. |
| Library merge | `src/lib/library.ts` | Three-way merge of two library documents against the last agreed copy. |
| Sync keys and encryption | `src/lib/live.ts` (small additions) | A second link type, `#sync=<key>`, derived with its own HKDF salt so a sync key can never open an audio room. Same XChaCha20 encryption. |
| Server rules | `src/lib/liveServer.ts` | Take the size cap and expiry as settings. Audio rooms keep 256 KB and 90 days. Journal rooms get about 2 MB and no expiry. |
| API route | `src/app/api/sync/[room]/route.ts` (new) | Same shape as the live route, with the journal settings. |
| Sync loop | `src/lib/librarySync.ts` (new) | Fetch, merge, save locally, send. Copied from `liveSync.ts`: polls every 5 s while the page is visible, sends 600 ms after an edit. |
| Local sync state | `src/lib/db.ts` | A new `syncState` store holding the key, server version and last agreed copy. Needs a database version bump with a migration. |
| Screen | `src/components/SyncMenu.tsx` | Start screen, under the journal list: turn on sync, copy link (the link stays visible while sync is on), status, stop sync. Opening a `#sync=` link shows a "Join journal sync?" panel in `page.tsx` and does nothing until confirmed. While sync is off, `JoinByLink.tsx` adds a box to paste a link or scan a QR code, which opens that same panel. |

## The library document

One JSON object: journals by id, plus groups. Each journal carries its text fields, its lists (taste, assets, audit notes, release items), group and order. Anything with a file keeps its metadata and gets `fileElsewhere: true` when it arrives on a device without the file. Files themselves never go in.

## Merging

The base is the copy both sides last agreed on, saved with the sync state. This is how a deletion is told apart from "never had it".

- **Whole journal.** Only one side changed it: take that side. Deleted on one side and edited on the other: the edit wins and the journal comes back.
- **Single-value fields** (name, type, group, order): changed on one side takes it. On both, the later `updatedAt` wins.
- **Free text** (brief, tighten, reflection): changed on one side takes it. On both, the later one stays in place and the other is appended below as `Other version (<device time>)`. Nothing is dropped.
- **List items** (taste, assets, audit notes, release items), matched by `id`: added on one side is kept. Changed on one side takes it. Changed on both: keep the later one and add the other as a copy with a new id and "(other version)" in its title. Deleted on one side and edited on the other: the edit wins.
- Whichever device uploads first just wins cleanly. Only the second device does a real merge, so "other version" blocks aren't created twice.

## Why these choices

- **One room for the whole library.** A new journal made on the phone needs no setup. The cost is that one blob has the cap; if a quick measure shows real libraries are near it, splitting into several rooms from one key is the fallback.
- **Own route and key type, not stretching the audio one.** It keeps the audio live links untouched (their tests and the plugin's test vectors stay valid) and lets journals have different limits.
- **Polling, not push.** Already works, costs little, and an unchanged room is a tiny "not modified" reply.
- **QR code from `qrcode-generator`.** The one new dependency: tiny, nothing else pulled in. `src/lib/qrCode.ts` turns the link into SVG path data and `SyncMenu` draws it, so there are no images, scripts or CSP changes. It works offline. It is always black on white, whatever the theme, because cameras need the contrast.

## Milestone 6: pictures

Status: signed off 2026-12-22 (Vercel Blob and the `@vercel/blob` dependency). Built. The tests use an in-memory store, so a real Blob store still needs trying on the live site.

Goal: a synced device shows a smaller copy of each picture instead of "File is on your other device". Originals never leave the device they were added on. Audio, video and PDFs still don't sync.

### Storage and cost

Pictures go in Vercel Blob (file storage from the company that already hosts the app), in a private store.

| Option | Free amount | Why or why not |
| --- | --- | --- |
| **Vercel Blob (chosen)** | 1 GB stored, 10 GB downloads and 2,000 uploads a month | No new account. On the free (Hobby) plan it can't bill: past a limit, storage is switched off for 30 days. |
| Cloudflare R2 | 10 GB stored | Much roomier, but a second company, account and set of keys. |
| The Redis we already use | 30 to 250 MB, depending on the provider | Too small, and filling it would break text sync as well. |

A shrunk picture should be about 250 KB (an estimate, to be measured), so 1 GB holds roughly 4,000. Limits are from [Vercel's pricing page](https://vercel.com/docs/vercel-blob/usage-and-pricing), checked 2026-12-22.

This needs one new dependency, `@vercel/blob`, and a private Blob store connected to the Vercel project (setup steps are in the [README](../README.md#journal-sync)).

### How it works

| Part | Where | Job |
| --- | --- | --- |
| Which pictures | `src/lib/pictures.ts` (pure) | Lists a journal's pictures, holds the size limits and names the downloaded copies. |
| Shrink | `src/lib/pictureShrink.ts` | Longest side 1600 px, saved as JPEG at quality 0.8 (0.6 if it's still too big), with white behind any transparency. Animated pictures become a still. A picture the browser can't read (often iPhone HEIC files opened on Windows) is skipped, keeps the placeholder and isn't retried. |
| Encrypt | `src/lib/live.ts` | Same XChaCha20 encryption as text, with its own key made from the sync key. |
| API route | `src/app/api/sync/[room]/picture/[id]/route.ts`, rules in `src/lib/pictureServer.ts` | Upload and download through our own site, so the security headers don't change. Needs the link's write token and an existing room, for downloads too. |
| Picture sync | `src/lib/pictureSync.ts` | Uploads and downloads, described below. |
| Screen | `useSyncedPicture.ts`, `OtherDevicePicture.tsx`, `MediaBoard.tsx` | Shows the copy where the original is elsewhere. |

- **Which pictures:** taste and release images, link preview pictures, and assets, drafts and finals that are image files.
- **Uploading:** after each successful text sync, one picture at a time, including ones added before sync was on. What has been sent is remembered in the browser (`picturesSent.ts`), so it isn't sent again.
- **Downloading:** when its journal is opened, two at a time, then kept for offline use. If the other device hasn't uploaded it yet, it's asked for again after about 5, 20 and 60 seconds, then the next time the journal is opened.
- **Naming:** each stored file is named with a scrambled code made from the sync key and where the picture sits, so the server learns nothing from names. A replaced draft or final gets a new name, so the old copy isn't shown. An asset's file name is part of its code too, so two devices attaching differently named files to one asset don't overwrite each other's copy.
- **Downloaded copies are kept apart from originals.** They never overwrite one, and `.journal` export leaves them out.
- **Stopping sync** deletes every picture for that room on the server, then the text. If either fails, sync stays on so you can try again. A link that has stored no pictures skips the picture step, so a storage problem can't block it. If the Blob store has been disconnected from the project, stopping sync still removes the text and leaves the encrypted pictures behind.
- **Rate limit:** 60 picture requests a minute per address, counted apart from text sync so a big first upload can't stall it. After being refused, the app waits a minute.
- **If storage is full, switched off or not set up,** text sync carries on and the sync menu says pictures can't sync right now. Uploads try again after 5 minutes.

### Limits and risks

- Upload cap of 1 MB per picture and 200 MB per sync link. Sending a picture again counts again, so the total can read high.
- Anyone can make a sync or live link on the live site, so there are ceilings (`liveServer.ts`, `pictures.ts`): 6 sync rooms, 20 live rooms, 5 new rooms of each kind per address per day, and 900 MB of pictures across all links. A stranger can use up the places and stop new links being made, or use up the picture total and stop new pictures uploading on every link. They can't fill storage, and text keeps syncing. Sync rooms never expire, so places taken by a stranger are only freed by deleting them in the database. Rooms made before the ceilings aren't counted until they're next written, and picture bytes stored before then aren't in the total.
- Not capped: the free picture store's monthly upload and download allowances. A stranger could use them up, and pictures would stop syncing for up to 30 days.
- A picture deleted from a journal stays in storage (encrypted) until sync is stopped. Deleting it safely is fiddly, because an edit on the other device can bring the item back.
- More than 2,000 pictures in one month, say from a very large first upload, would hit the upload limit.

## Milestone 7: installable, opens offline

Status: signed off 2026-12-22 (hand-written service worker, no new dependency).

Goal: install the app on a phone or computer, and open it with no connection. Journals already live on the device, so once the page itself is cached, writing works. Sync catches up when you're back online.

### How it works

A "service worker" is a small script the browser runs between the page and the network. It keeps copies of the app's files and hands them back when there's no connection. We write it by hand, with no new dependency.

| Part | Where | Job |
| --- | --- | --- |
| Service worker | `public/sw.js` (generated, not committed) | On install, saves every app file to a cache named after the build. Answers page loads and static files from the cache, and any page address (with a query or `#sync=` hash) opens the cached `/`. Never touches `/api/` (sync and live links) or other sites. Deletes caches from older builds when it takes over. Its logic is `scripts/sw.template.js`. |
| Build step | `scripts/make-sw.mjs` (with `scripts/swBuild.mjs`), run by `npm run build` after `next build` | Lists every file in `.next/static`, adds `/`, the manifest and `icon.svg`, and writes them into `sw.js`. The cache name is a hash of the build id and the file list. Same input gives the same output, so no AI involved. |
| Manifest | `src/app/manifest.ts` | Name, colours (match the existing theme colours), and icons, so Chrome and Android offer "Install" and iPhone's "Add to Home Screen" gets a proper icon. |
| Icons | `public/icons/` | 192 and 512 px, a maskable 512 px and a 180 px Apple icon, drawn from the existing `icon.svg` by `scripts/make-icons.mjs`. |
| Register and update prompt | `src/components/AppUpdate.tsx` | Registers the worker (production only) and checks for a new build whenever the tab becomes visible. When one is waiting, shows "New version ready." with a Reload button and swaps only when pressed. |
| Offline messages | sync menu, pasted video and audio players (`src/lib/useOnline.ts`) | One short line each when offline, instead of a spinner or error. Live links are not given a message of their own. |

### Update flow

1. You open the app. The worker serves the cached copy straight away. The browser checks for a newer worker on open and whenever the tab becomes visible.
2. A new build downloads into its own cache and waits. The old one keeps running, so nothing changes under you mid-entry.
3. "New version ready." appears with a Reload button. Pressing it switches over and reloads. Pressing nothing leaves you on the old build until the next time you close and reopen the app.

### Why these choices

- **Precache everything at install, not as you go.** The app is only 1.2 MB, and as-you-go would leave gaps (for example the audio analysis worker would only be cached after you'd used it once, and offline use would then break at a surprising moment).
- **Hand-written worker, no library.** A library such as Workbox would add a dependency for a job this small. The build step covers what it would do.
- **Page loads: cache first.** Opening is instant and works offline. The cost is that a new version only shows when you press Reload, or after you close and reopen the app. That's the intended trade.
- **Security headers stay.** The worker file is same-origin, which the current `script-src 'self' 'unsafe-inline'` and `worker-src 'self' blob:` already allow, so the policy in `next.config.ts` did not need loosening. `sw.js` is served with no-cache so updates are seen. The `Permissions-Policy` header is a separate matter: see [Microphone permission](#microphone-permission).
- **Pasted video and audio players need the internet by nature.** They show "Needs a connection to play." offline. Nothing is cached for them. Sync shows its own offline line, and live links just fail to reach the server.

### Risks

- An old page keeps calling `/api/` with old client code until Reload, so API changes must stay backwards compatible for one version.
- If the worker is wrong, it can serve a stale app. The update prompt and a "cache named after build id" rule limit this, and the Playwright test covers going offline and coming back.
- iPhone installs behave differently from Chrome's (for example, storage can be cleared if the app isn't used for a while). This is why the real phone test is on the roadmap.
- Local tests (`playwright test`) use `next start`, so the worker is generated by `npm run build`, not just by deployment. Browser tests run against the last build, so build first (`npm run test:e2e` does).

## Milestone 8: voice sketches

Intent, goals and anti-goals: [voice sketches design](superpowers/specs/2026-12-22-voice-sketches-design.md). This section is how it is built.

Goal: hum or sing a part in a music journal, loop it, and layer more takes on top while hearing the earlier ones. Every take is its own layer.

### Parts

| Part | Where | Job |
| --- | --- | --- |
| Card | `src/components/journal/VoiceSketch.tsx`, listed by `AssetsStage.tsx` (music journals only) | Notes, tempo, bars, click, Record, Play, and the layer list (volume, mute, solo, delete). Several cards per journal (one per song section), added with "Add voice sketch" and reordered with Up and Down. |
| Recorder | `src/lib/sketchRecorder.ts` and `public/sketch-recorder.worklet.js` | An AudioWorklet (a script that runs inside the browser's audio system) copies the mic's samples out in batches, each tagged with its absolute frame number on the audio clock. Opens the mic with echo cancelling, noise suppression and auto volume all off, and turns it off as soon as the take ends or fails. |
| Player | `src/lib/sketchPlayer.ts` | Plays the layers as a loop and records new ones over it. See below for its own engine. |
| Timing maths | `src/lib/sketchTiming.ts` (pure) | Loop length, the capture window, and the click schedule. Pure so Node tests can cover it. |
| Card helpers | `src/lib/sketchCard.ts` (pure) | Layer names, when tempo is locked, adding and removing layers, and resampling. |
| WAV | `src/lib/wav.ts` (pure) | Encodes and decodes mono 16-bit WAV, and mixes layers. |
| Data | `Sketch` and `SketchLayer` in `src/lib/journal.ts` | Settings and the layer list live on the journal as text (`sketches` is missing on older journals). Audio is not in them. |

### How it fits together

- **Its own Engine.** `SketchPlayer` creates a second `Engine` (the same multi-lane player the audit uses, exposed to tests under its own hook name). The audit's engine and whatever it has loaded are never touched. One lane per layer, looped over the sketch length.
- **One clock.** Clicks, the layers' start and the mic's frame numbers all use that engine's one `AudioContext` clock, which is what keeps layers lined up.
- **Delay correction.** The singer hears the backing late (output latency) and the mic delivers late (input latency). `captureWindow` shifts the slice it keeps from the capture by output plus input latency, using what the browser reports (`outputLatency`, falling back to `baseLatency`, and the input track's `latency`). Every layer is late by the same amount, so one correction lines them all up. There is no tap-along calibration and no per-layer nudge.
- **One pass.** The loop is always bars x 4 beats at the BPM (`loopSeconds` in `sketchTiming.ts`), whether or not the click is audible. Record plays a one-bar count-in (4 beats, silent but counted in seconds with the click off), records exactly one pass and saves it. With the click off and the loop already playing, a take waits for the loop's next start instead. BPM and bars are locked while there are layers, since changing them would break the alignment, and deleting every layer unlocks them. The click is only a sound, so it can change at any time (not while recording). `Sketch.loopSeconds` is a leftover override from an earlier "press Stop to set the length" mode and is only read, never written.
- **Sections.** One card per section of the song. A new card copies the last card's BPM and click (`newSketch`), each card keeps its own bars, and cards can be moved up and down. Each card has a free-text `notes` field.
- **Stop mid-pass.** Stopping early, hiding the page, or the mic ending by itself keeps what was captured, padded with silence to one loop, as a layer named "Layer N (cut short)" (`sketchSave.ts` does the save so it still works after the card has gone).
- **Storage.** Each layer is a mono WAV in the existing `files` store, in slot `sketch/<sketchId>/<layerId>` (`sketchSlot` in `journal.ts`). A layer recorded at another device's sample rate is resampled when loaded. `.journal` export and import carry these like any other file.
- **Sync.** Names, settings and layer lists sync as text. `library.ts` marks every layer `fileElsewhere`, so the other device shows "File is on your other device" and plays nothing for it. `mergeSketches` in `libraryMerge.ts` merges sketches and their layers by id, with the journal that was updated later winning a clash. It makes no "(other version)" copy, because a copy would get a new id and lose its link to the audio bytes.
- **Markdown.** `journalMarkdown.ts` writes one line per sketch under Asset creation, for example `- Voice sketch chorus idea (90 BPM, 4 bars): hum bass, melody`. Importing that Markdown brings it back as a plain asset, not a sketch, and no audio is in it.
- **Draft.** There is no "Use as draft" button. Bring the demo into step 3 (Assemble draft) as a normal file.
- **Offline.** The worklet file is plain JavaScript with no build step so the service worker can cache it as it is (checked in `tests/swBuild.test.ts`).

### Microphone permission

`next.config.ts` sends `Permissions-Policy: camera=(self), microphone=(self), geolocation=(), browsing-topics=()`. `(self)` allows the mic and camera for this site's own pages only (embedded frames still get nothing), and the browser still asks the person the first time. The camera is only for scanning a sync QR code in the join box (`JoinByLink.tsx`). Location and topics stay blocked. `tests/e2e/voiceSketch.spec.ts` checks the header, and `tests/e2e/syncMenu.spec.ts` checks the camera gives a picture.

### Tests

`tests/sketchTiming.test.ts`, `tests/sketchCard.test.ts`, `tests/wav.test.ts` (pure maths), merge and Markdown cases in the library and Markdown tests, and `tests/e2e/voiceSketch.spec.ts`, which records with Chromium's fake microphone (record, reload, click toggle with layers, notes, new card copies tempo, reordering, mic stopping by itself, cut short, 375 px, loop length, delete, offline). Real phone timing is not covered and is checked by ear.

## Milestone 9: jnsy.studio skin

Why: the app is part of the portfolio, so it should look like the same studio. Source: the [site preview](https://jnsy-studio-r11tm06ss-tylermljones-projects.vercel.app/), whose values match `app/globals.css` in the jnsy.studio repo at commit `32f1eaa`. The live site currently looks different.

### Look

- Colours: paper `#f4f3ef`, ink `#0a0a0c`, secondary text `#5c5c5c`, blue `#2a3be8` (header, links, focus, selection), red `#d92b1a` (delete and recording), dividers ink at 14% and 40%.
- Type: IBM Plex Sans for headings and writing, VT323 only for short labels (menu, dates, section labels, clock). Loaded with `next/font`, which puts the files in the build, so offline still works.
- Shape: square corners, thin dividers, a blue header bar holding only the jnsy.studio link.
- Labels like `01:01 · music` above headings and journal rows. Decoration only, hidden from screen readers.
- Waveform and audio panels stay dark (`#0a0a0c`), with amber `#f0a330` as their highlight. Stem and frequency colours don't change.
- Light only. The dark theme is removed.
- App icon, browser bar and splash colours change to match.

Mostly `globals.css`, plus `layout.tsx`, `manifest.ts`, the icons, one canvas colour in `MediaBoard.tsx` and small markup for the header and labels.

### Not changing

Layouts, controls, wording, saved data, sync.

### Ways considered

- **New skin, same layout (chosen by Tyler).** Low risk.
- New skin and new layouts like the site's Work and Blog pages. Closer match, much more to retest.
- The above plus the site's intro and screen effects. Gets in the way of a writing tool.

### Risks

Bigger type makes pages taller, which can push drag targets off screen (`groups.spec.ts` catches this). VT323 is hard to read when small, so never below 16px.

## Decision log

- 2026-12-23: Restyle to match jnsy.studio as a skin only, light only. Why: it matches the site with little risk to sync, drag and drop and sketches.
- 2026-12-22: Pictures (Milestone 6) go in a private Vercel Blob store, encrypted on the device, through our own API route. Uses the new `@vercel/blob` dependency. Why: no new account, it can't bill on the free plan, and Redis is too small. Cloudflare R2 is roomier but means a second company and set of keys.

- 2026-12-22: Added a join box (paste or camera scan) for the installed app. Why: a phone's camera app always opens links in the browser, never the installed app, and iPhones can't be made to. Scanning from inside the app avoids that. Used `jsqr` (about 130 KB, no dependencies) because the browser's own QR reader only exists in Chrome on Android. Both routes feed the existing confirm panel, so nothing joins without a yes.
- 2026-12-22: Added a QR code for the sync link using `qrcode-generator`. Why: scanning is much easier than moving a long link to a phone, and the library is tiny, has no dependencies and draws plain SVG. Picked over the bigger `qrcode` package and over hand-writing an encoder (more risk of codes that won't scan).
- 2026-12-21: Pictures will sync later as shrunk, encrypted copies in file storage (Milestone 6). Audio and video stay on their own device. Why: pictures are most of what's worth seeing on a phone, and small enough to be cheap. First version stays text only so it ships sooner.
- 2026-12-21: Encrypted blob in existing Redis rather than a readable database. Safer (no login to get wrong, a leak shows nothing) and easier (the encryption already exists).
- 2026-12-21: Journal rooms never expire and have a bigger size cap. Journals shouldn't vanish after a quiet quarter.
- 2026-12-22: The sync menu sits under the journal list, not above it, and the private link stays visible while sync is on. Why: above the list it pushed the drag-and-drop targets down the page; showing the link lets it be copied again later. Joining a link on a device already synced to a different one warns that it replaces the old link and does not delete the old server copy.
- 2026-12-22: Installable offline app (Milestone 7): hand-written service worker, everything in `.next/static` saved at install, generated by `scripts/make-sw.mjs` after the build. `public/sw.js` is not committed, so every build makes its own. Why: no new dependency, no gaps offline, and the cache name follows the build so the page that is open keeps its files until its own tab reloads. A new version waits for the person to press Reload. If a second tab is open, it is claimed by the new worker too and old caches are deleted, so that tab shows "Reload to finish updating." and keeps running old code until it reloads.
- 2026-12-22: Voice sketches (Milestone 8): a journal can hold several sketches, each its own card. Why: verse and chorus ideas are separate loops, and one card per idea keeps tempo and length simple.
- 2026-12-22: The sketch player owns its own `Engine` instead of sharing the audit's. Why: the audit's engine holds the draft and its stems, so loading layers into it would unload them.
- 2026-12-22: Delay correction is the capture window (browser-reported output and input latency) plus a per-layer nudge, with no tap calibration yet. Why: the estimate lines every layer up by the same amount, and the nudge fixes any leftover by ear. Add calibration only if the estimate is poor on Tyler's iPhone.
- 2026-12-22: Sketches merge by id, the later side wins (but BPM, bars and loop length follow the side that has layers, or the older first layer if both do; the click and the notes merge like ordinary settings), and no "(other version)" copy is made. Why: a copy gets a new id, which would lose its link to the audio file.
- 2026-12-22: Voice sketch rework after Tyler tried it. The loop length is always bars x BPM and the click is only a sound that can change any time. The "press Stop to set the length" mode, the per-layer nudge and "Use as draft" are gone (this replaces the delay correction decision above: there is no nudge, only the automatic latency estimate). Each card gets a notes box, and a new card copies the last card's tempo and click. Why: the length rule was confusing with the click off, the click locked after the first layer, and Tyler would rather bring the demo into step 3 himself. Song sections stay one card each rather than sections inside one sketch, to keep the saved data and sync unchanged. Revisit if playing sections end to end is wanted.
- 2026-12-22: Header is now `microphone=(self)`, and the camera stays blocked (`camera=()`). Why: only this site's own pages need the mic. (The camera block stopped the join box from scanning; see 2026-12-23.)
- 2026-12-22: Pressing Stop mid-pass saves the take as "Layer N (cut short)" instead of discarding it. Why: a take must never be lost. Takes under 0.1 s are dropped, and Stop during the count-in saves nothing (nothing was sung yet).
- 2026-12-22: Picture requests have their own rate limit, and downloads go two at a time. Why: a full board or a big first upload would otherwise run into the limit or stall text sync.
- 2026-12-23: The camera is allowed for this site's own pages (`camera=(self)`). Why: `camera=()` blocked "Scan QR" in the join box for everyone.
- 2026-12-24: `/demo` opens a filled-in journal for jnsy.studio, served by the same page so it works offline, and left out of sync. Why: a first visit opened onto an empty list.
- 2026-12-24: "Taste shopping" is now "Moodboard". The saved data still calls it `taste`, and old Markdown files with the old heading still import. Why: the old name didn't say what the section is.
- 2026-12-24: Something dragged onto a board with a web address is saved as a link, even if it also carries a picture. Why: keeping the source matters more than keeping the file, and the link preview fetches the picture anyway.
- 2026-12-25: Ceilings on new sync and live rooms, and on total synced pictures. Why: nothing stopped a stranger filling the free storage. Tyler chose ceilings over an invite code, so strangers can still use sync.

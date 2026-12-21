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
| Screen | `src/components/SyncMenu.tsx` | Start screen, under the journal list: turn on sync, copy link (the link stays visible while sync is on), status, stop sync. Opening a `#sync=` link shows a "Join journal sync?" panel in `page.tsx` and does nothing until confirmed. |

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
- **No QR code in the first cut.** It likely needs a new dependency. Copy link is enough to start, and QR is a later, separate decision.

## Milestone 7: installable, opens offline

Status: signed off 2026-12-22 (hand-written service worker, no new dependency).

Goal: install the app on a phone or computer, and open it with no connection. Journals already live on the device, so once the page itself is cached, writing works. Sync catches up when you're back online.

### How it works

A "service worker" is a small script the browser runs between the page and the network. It keeps copies of the app's files and hands them back when there's no connection. We write it by hand, with no new dependency.

| Part | Where | Job |
| --- | --- | --- |
| Service worker | `public/sw.js` (generated) | On install, saves every app file to a cache named after the build. Answers page loads and `/_next/static/` files from the cache. Never touches `/api/` (sync and live links) or other sites. |
| Build step | `scripts/make-sw.mjs`, run after `next build` | Lists every file in `.next/static` (26 files, 1.2 MB today), adds the page, and writes them into `sw.js` with the build id as the cache name. Same input gives the same output, so no AI involved. |
| Manifest | `src/app/manifest.ts` | Name, colours (match the existing theme colours), and icons, so Chrome and Android offer "Install" and iPhone's "Add to Home Screen" gets a proper icon. |
| Icons | `public/icons/` | 192 and 512 px, plus a 180 px Apple icon, drawn from the existing `icon.svg`. |
| Register and update prompt | `src/components/AppUpdate.tsx` (new) | Registers the worker. When a new build is waiting, shows "New version ready. Reload" and swaps only when pressed. |
| Offline messages | sync menu, live link and pasted-player panels | One short line each when offline, instead of a spinner or error. |

### Update flow

1. You open the app. The worker serves the cached copy straight away, then checks for a newer build in the background.
2. A new build downloads into its own cache and waits. The old one keeps running, so nothing changes under you mid-entry.
3. "New version ready. Reload" appears. Pressing it switches over and reloads. Pressing nothing leaves you on the old build until the next time you close and reopen the app.

### Why these choices

- **Precache everything at install, not as you go.** The app is only 1.2 MB, and as-you-go would leave gaps (for example the audio analysis worker would only be cached after you'd used it once, and offline use would then break at a surprising moment).
- **Hand-written worker, no library.** A library such as Workbox would add a dependency for a job this small. The build step covers what it would do.
- **Page loads: cache first, then update.** Opening is instant and works offline. The cost is that a new version shows on the second open, or when you press Reload. That's the intended trade.
- **Security headers stay.** The worker file is same-origin, which the current `script-src 'self'` and `worker-src 'self'` already allow, so the policy in `next.config.ts` shouldn't need loosening. `sw.js` is served with no-cache so updates are seen. To be checked while building.
- **Pasted video and audio players and live links need the internet by nature.** They show "Needs a connection" offline. Nothing is cached for them.

### Risks

- If the worker is wrong, it can serve a stale app. The update prompt and a "cache named after build id" rule limit this, and the Playwright test covers going offline and coming back.
- iPhone installs behave differently from Chrome's (for example, storage can be cleared if the app isn't used for a while). This is why the real phone test is on the roadmap.
- Local tests (`playwright test`) use `next start`, so the worker must also be generated by `npm run build`, not just by deployment.

## Decision log

- 2026-12-21: Pictures will sync later as shrunk, encrypted copies in file storage (Milestone 6). Audio and video stay on their own device. Why: pictures are most of what's worth seeing on a phone, and small enough to be cheap. First version stays text only so it ships sooner.
- 2026-12-21: Encrypted blob in existing Redis rather than a readable database. Safer (no login to get wrong, a leak shows nothing) and easier (the encryption already exists).
- 2026-12-21: Journal rooms never expire and have a bigger size cap. Journals shouldn't vanish after a quiet quarter.
- 2026-12-22: The sync menu sits under the journal list, not above it, and the private link stays visible while sync is on. Why: above the list it pushed the drag-and-drop targets down the page; showing the link lets it be copied again later. Joining a link on a device already synced to a different one warns that it replaces the old link and does not delete the old server copy.

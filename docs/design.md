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
- **Security headers stay.** The worker file is same-origin, which the current `script-src 'self' 'unsafe-inline'` and `worker-src 'self' blob:` already allow, so the policy in `next.config.ts` did not need loosening. `sw.js` is served with no-cache so updates are seen.
- **Pasted video and audio players need the internet by nature.** They show "Needs a connection to play." offline. Nothing is cached for them. Sync shows its own offline line, and live links just fail to reach the server.

### Risks

- An old page keeps calling `/api/` with old client code until Reload, so API changes must stay backwards compatible for one version.
- If the worker is wrong, it can serve a stale app. The update prompt and a "cache named after build id" rule limit this, and the Playwright test covers going offline and coming back.
- iPhone installs behave differently from Chrome's (for example, storage can be cleared if the app isn't used for a while). This is why the real phone test is on the roadmap.
- Local tests (`playwright test`) use `next start`, so the worker is generated by `npm run build`, not just by deployment. Browser tests run against the last build, so build first (`npm run test:e2e` does).

## Decision log

- 2026-12-22: Added a join box (paste or camera scan) for the installed app. Why: a phone's camera app always opens links in the browser, never the installed app, and iPhones can't be made to. Scanning from inside the app avoids that. Used `jsqr` (about 130 KB, no dependencies) because the browser's own QR reader only exists in Chrome on Android. Both routes feed the existing confirm panel, so nothing joins without a yes.
- 2026-12-22: Added a QR code for the sync link using `qrcode-generator`. Why: scanning is much easier than moving a long link to a phone, and the library is tiny, has no dependencies and draws plain SVG. Picked over the bigger `qrcode` package and over hand-writing an encoder (more risk of codes that won't scan).
- 2026-12-21: Pictures will sync later as shrunk, encrypted copies in file storage (Milestone 6). Audio and video stay on their own device. Why: pictures are most of what's worth seeing on a phone, and small enough to be cheap. First version stays text only so it ships sooner.
- 2026-12-21: Encrypted blob in existing Redis rather than a readable database. Safer (no login to get wrong, a leak shows nothing) and easier (the encryption already exists).
- 2026-12-21: Journal rooms never expire and have a bigger size cap. Journals shouldn't vanish after a quiet quarter.
- 2026-12-22: The sync menu sits under the journal list, not above it, and the private link stays visible while sync is on. Why: above the list it pushed the drag-and-drop targets down the page; showing the link lets it be copied again later. Joining a link on a device already synced to a different one warns that it replaces the old link and does not delete the old server copy.
- 2026-12-22: Installable offline app (Milestone 7): hand-written service worker, everything in `.next/static` saved at install, generated by `scripts/make-sw.mjs` after the build. `public/sw.js` is not committed, so every build makes its own. Why: no new dependency, no gaps offline, and the cache name follows the build so the page that is open keeps its files until its own tab reloads. A new version waits for the person to press Reload. If a second tab is open, it is claimed by the new worker too and old caches are deleted, so that tab shows "Reload to finish updating." and keeps running old code until it reloads.

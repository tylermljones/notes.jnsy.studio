# Installable, offline-opening app: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app installs on a phone or computer, opens with no connection, and offers a "New version ready" reload instead of swapping silently.

**Architecture:** A hand-written service worker (`public/sw.js`, generated after `next build` from a template plus the list of files in `.next/static`) precaches the whole app on install and answers page and static-file requests from the cache. A small React component registers it and shows the update prompt. No new dependency.

**Tech Stack:** Next.js 16 (webpack, `next start`), React 19, Playwright, Node's built-in test runner.

**Spec:** [docs/design.md](../../design.md), section "Milestone 7: installable, opens offline" (signed off 2026-12-22). Roadmap: [docs/roadmap.md](../../roadmap.md), Milestone 7.

## Global Constraints

- No new dependency (design decision, signed off).
- Cache name includes a version derived from the build, so a new build never overwrites the cache the running page uses.
- The worker never touches `/api/` or any other origin.
- Security headers in `next.config.ts` stay as they are (`script-src 'self'`, `worker-src 'self'`). Only add what the worker file needs (no-cache for `/sw.js`).
- A new version only takes over when the person presses Reload.
- Files that `npm test` imports run under Node type stripping: no constructor parameter properties.
- Browser tests run against the last build: use `npm run build` before `playwright test`, or `npm run test:e2e`.
- NZ spelling and no em-dashes in anything people read (UI text, docs).

## Review Focus

- Offline load of a URL with a query or a `#sync=` hash opens the cached app, not the browser's offline error page.
- A request the worker doesn't own (`/api/sync/...`, `/api/live/...`, `/api/preview`, another site) is never answered from cache and never cached.
- Reload while offline after install on the same visit works (worker takes control on first install).
- An update found while the person is mid-entry does not reload the page by itself.
- Old caches from earlier builds are deleted once the new worker takes over.

## File structure

- `scripts/swBuild.mjs`: pure `buildServiceWorker(...)` function. One job: turn a template and a file list into the worker text.
- `scripts/make-sw.mjs`: reads `.next/BUILD_ID` and `.next/static`, calls `buildServiceWorker`, writes `public/sw.js`.
- `scripts/sw.template.js`: the worker's own logic, with placeholders for version and file list.
- `scripts/make-icons.mjs`: one-off script that renders the icon PNGs with Playwright. Output is committed.
- `src/app/manifest.ts`: web app manifest.
- `public/icons/`: icon PNGs (output of `make-icons.mjs`).
- `src/components/AppUpdate.tsx`: registers the worker, shows the update prompt.
- `src/lib/useOnline.ts`: tiny hook for `navigator.onLine`.
- `tests/swBuild.test.ts`, `tests/e2e/offline.spec.ts`.

---

### Task 1: Service worker generator and worker logic

**Files:**
- Create: `scripts/swBuild.mjs`, `scripts/make-sw.mjs`, `scripts/sw.template.js`, `tests/swBuild.test.ts`
- Modify: `package.json` (`build` script), `.gitignore` (add `public/sw.js`)

**Interfaces:**
- Produces: `buildServiceWorker(opts: { template: string; buildId: string; files: string[] }): string`. `files` are URL paths such as `/_next/static/chunks/main-abc.js`. Output replaces the placeholders `__VERSION__` (string) and `__PRECACHE__` (JSON array) in the template. The array is sorted and always starts with `"/"`, `"/manifest.webmanifest"` and `"/icon.svg"`, then the files. `__VERSION__` is `"app-" + first 12 hex chars of the SHA-256 of buildId + "\n" + the sorted list`.
- Produces: `public/sw.js` after `npm run build`.

- [ ] **Step 1: Write failing tests in `tests/swBuild.test.ts`.** Cases: output contains every file and the three fixed entries; same input twice gives identical text; changing one file name or the build id changes the `app-` version; file order in the input doesn't change the output; template placeholders are all gone.
- [ ] **Step 2: Run `npm test` and confirm the new tests fail** (module not found).
- [ ] **Step 3: Implement `buildServiceWorker` in `scripts/swBuild.mjs`** with Node's `crypto`. Plain `.mjs`, no types, so `node scripts/make-sw.mjs` runs without flags.
- [ ] **Step 4: Write `scripts/sw.template.js`** with these behaviours:
  - `install`: open cache `__VERSION__`, `addAll` the precache list (use `cache: "reload"` requests so it fetches fresh copies, not the browser's HTTP cache). Do not call `skipWaiting` here.
  - `activate`: delete every cache whose name starts with `app-` and isn't `__VERSION__`, then `clients.claim()`.
  - `message`: if `event.data?.type === "SKIP_WAITING"`, call `skipWaiting()`.
  - `fetch`: ignore anything that isn't GET, isn't same-origin, or whose path starts with `/api/`. Navigations (`request.mode === "navigate"`): answer with the cached `"/"` (match with `ignoreSearch: true`); if it's missing, fall through to the network. Other same-origin GETs: cache first, then network (don't add to the cache).
- [ ] **Step 5: Write `scripts/make-sw.mjs`:** read `.next/BUILD_ID`, list files under `.next/static` recursively (skip `.map` files if any), map to `/_next/static/...` paths, write `public/sw.js`. Exit non-zero with a clear message if `.next/static` is missing.
- [ ] **Step 6: Change `package.json` `build` to `next build --webpack && node scripts/make-sw.mjs`.** Add `public/sw.js` to `.gitignore`.
- [ ] **Step 7: Run `npm test`** (new tests pass, existing 167 still pass) **and `npm run build`**, then check `public/sw.js` exists, has no `__VERSION__` text left, and lists the 26-ish static files.
- [ ] **Step 8: Commit** `git add scripts tests/swBuild.test.ts package.json .gitignore` with message "Generate a service worker from the build".

---

### Task 2: Manifest, icons and headers

**Files:**
- Create: `src/app/manifest.ts`, `scripts/make-icons.mjs`, `public/icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` (180 px)
- Modify: `src/app/layout.tsx` (apple touch icon via `metadata.icons.apple`), `next.config.ts` (headers for `/sw.js`)
- Test: `tests/e2e/offline.spec.ts` (first test only; the file grows in Task 4)

**Interfaces:**
- Consumes: `src/app/icon.svg` (existing art), theme colours `#ece8e1` (light) and `#121110` (dark) from `layout.tsx`.
- Produces: `/manifest.webmanifest` with `name: "Creative journal, jnsy"`, `short_name: "Journal"`, `start_url: "/"`, `display: "standalone"`, `background_color` and `theme_color` `#121110` (the icon art is dark), icons 192, 512 and a maskable 512.

- [ ] **Step 1: Write failing e2e test "manifest and icons are served"** in `tests/e2e/offline.spec.ts`: fetch `/manifest.webmanifest`, check name, `display`, and that each listed icon URL returns 200 with an image content type; check `/sw.js` returns 200 with `cache-control` containing `no-cache`.
- [ ] **Step 2: Run `npm run build` then `npx playwright test offline.spec.ts`; confirm it fails.**
- [ ] **Step 3: Implement `src/app/manifest.ts`** (`MetadataRoute.Manifest`).
- [ ] **Step 4: Write `scripts/make-icons.mjs`:** with Playwright's Chromium, render `src/app/icon.svg` onto a canvas page at 192, 512 and 180 px, plus a maskable 512 with the art at 60 percent centred on the same dark background, and save PNGs to `public/icons/`. Run it once and commit the PNGs. Look at the images afterwards.
- [ ] **Step 5: Add the apple touch icon** to `metadata` in `layout.tsx` and a `/sw.js` header block (`Cache-Control: no-cache`, `Service-Worker-Allowed: /`) in `next.config.ts`, leaving the existing header block untouched.
- [ ] **Step 6: Rebuild and run `npx playwright test offline.spec.ts`; confirm it passes.** Also run `npm run test:e2e`; the whole suite must still pass.
- [ ] **Step 7: Commit** with message "Add app manifest, icons and sw.js headers".

---

### Task 3: Register the worker and the update prompt

**Files:**
- Create: `src/components/AppUpdate.tsx`
- Modify: `src/app/layout.tsx` (render `<AppUpdate />`), `src/app/globals.css` (small banner style matching existing notices)
- Test: `tests/e2e/offline.spec.ts`

**Interfaces:**
- Produces: `AppUpdate()` component. Registers `/sw.js` only when `process.env.NODE_ENV === "production"`. When `registration.waiting` exists and the page already has a controller, shows a banner with text "New version ready." and a button "Reload". Pressing it posts `{ type: "SKIP_WAITING" }` to the waiting worker, and on `controllerchange` calls `location.reload()` once. It never reloads without the press. Checks for updates (`registration.update()`) when the page becomes visible again. Banner has `role="status"`.

- [ ] **Step 1: Write failing e2e test "update prompt waits for Reload".** Load `/`, wait for `navigator.serviceWorker.ready` and a controller. Then use `page.route("**/sw.js", ...)` to return the real worker text with `// changed` appended, call `registration.update()` in the page, and expect the "New version ready." banner. Type something into a journal field first and confirm the page didn't reload by itself (a `window.__marker` value set before is still there). Press Reload, wait for the reload, and expect the banner gone and `__marker` cleared.
- [ ] **Step 2: Run it and confirm it fails.**
- [ ] **Step 3: Implement `AppUpdate.tsx`** and mount it in the layout. Use a ref so only one reload happens. Don't show the banner on the very first install (no previous controller).
- [ ] **Step 4: Rebuild and run the test; confirm it passes.** Then run `npm run test:e2e` for the whole suite (all existing tests must still pass with a worker active).
- [ ] **Step 5: Commit** with message "Register the service worker and ask before updating".

---

### Task 4: Offline messages and the offline test

**Files:**
- Create: `src/lib/useOnline.ts`
- Modify: `src/components/SyncMenu.tsx`, `src/components/journal/MediaBoard.tsx`, `src/components/Editor.tsx` (only if the live pill needs the same wording)
- Test: `tests/e2e/offline.spec.ts`

**Interfaces:**
- Produces: `useOnline(): boolean`, true on the server render, then follows `navigator.onLine` and the `online`/`offline` events.
- Copy (exact): sync menu shows "You're offline. Journals save on this device and send when you're back." when sync is on and offline. A pasted video or audio player shows "Needs a connection to play." in place of the iframe when offline; its link stays clickable. PDFs and uploaded files (blob URLs) are unaffected.

- [ ] **Step 1: Write failing e2e tests.**
  - "opens offline and keeps writing": load `/`, create a journal, wait for the worker to control the page, `context.setOffline(true)`, reload, expect the journal list shows it, open it, type into "The idea", `setOffline(false)`, reload, expect the text is still there.
  - "offline with a link hash and query": offline, go to `/?x=1#nothing`, expect the start screen heading, not a browser error.
  - "api is never cached": after the first load, list `caches` in the page and assert no cached request URL contains `/api/`.
  - "sync menu and players say so when offline": with sync on (reuse the setup used in `tests/e2e/syncMenu.spec.ts`), go offline and expect the sync message; with a pasted YouTube link in the taste board (mock `/api/preview` as other specs do), expect "Needs a connection to play." and no iframe.
- [ ] **Step 2: Run and confirm the new tests fail for the right reason.**
- [ ] **Step 3: Implement `useOnline` and the two message changes.** Keep markup and class names consistent with the neighbouring notices.
- [ ] **Step 4: Rebuild and run `npm run test:e2e`; the whole suite must pass.** Also run `npm test` and `npx tsc --noEmit`.
- [ ] **Step 5: Commit** with message "Open and write offline, with clear offline messages".

---

### Task 5: Docs

**Files:**
- Modify: `README.md`, `docs/spec.md`, `docs/design.md`

- [ ] **Step 1: README:** add a short "Install and use offline" part (what it does, how to install on Chrome and iPhone, that the page needs one online visit first, and the Reload prompt), and add the new files to the layout list. Run and test sections: mention that `npm run build` now also writes `public/sw.js`.
- [ ] **Step 2: spec.md:** change the out-of-scope line about the installable app to say it is done by Milestone 7, and update "Works offline for writing" if it needs it.
- [ ] **Step 3: design.md:** add a decision log line for 2026-12-22 (hand-written worker, precache everything, generated by a script after the build, `public/sw.js` is not committed). Note anything that turned out different from the draft.
- [ ] **Step 4: Commit** with message "Document the installable offline app".

---

## Self-review

- Spec coverage: worker and build step (Task 1), manifest and icons (Task 2), register and update flow (Task 3), offline messages and Playwright offline test (Task 4), docs (Task 5). The real-phone test and its roadmap tick are Tyler's.
- Open risk: whether Vercel keeps `public/sw.js` written after `next build`. Cannot be checked locally. Reported in the final report for a preview-deploy check.

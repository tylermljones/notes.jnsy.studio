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

- [ ] `syncState` store and database migration (existing database tests still pass)
- [ ] Sync loop: fetch, merge, save, send, retry, offline
- [ ] Journal edits trigger a send; remote changes show without a refresh
- [ ] Playwright, two browsers: a journal made in one appears in the other
- [ ] Playwright: same brief edited offline in both, reconnect, both versions kept

## Milestone 4: the screen

- [ ] Sync menu on the start screen: turn on, copy link, status, stop sync (deletes the server copy)
- [ ] Open a `#sync=` link on a fresh device: confirm before joining, then journals appear
- [ ] "File is on your other device" placeholder
- [ ] README and `docs/` updated to match

## Milestone 5: phone

- [ ] Journal page comfortable to write in at 375 px wide (fixes included)
- [ ] Tyler tries it on his real phone: add an entry, see it at home within about ten seconds
- [ ] Parked decision: QR code (needs a new dependency, Tyler to approve first)

## Milestone 6: pictures (later, after Milestones 1 to 5 work)

Not started. Needs a short design first and Tyler's sign-off, because it adds a file-storage service (a new cost) and a way to encrypt and upload files.

- [ ] Design: where encrypted pictures are stored, size and cost check, how the sync key protects them (Tyler to approve the service and cost)
- [ ] Shrink and encrypt a picture on the device, upload it, with tests
- [ ] Other device downloads, decrypts and shows it instead of "File is on your other device"
- [ ] Stopping sync also deletes the stored pictures

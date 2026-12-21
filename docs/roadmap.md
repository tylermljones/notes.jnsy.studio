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

- [ ] Server size cap and expiry become settings; audio rooms unchanged (existing server tests still pass)
- [ ] `/api/sync/[room]` route with journal settings and no expiry
- [ ] Server tests: oversize is refused with a clear message, no expiry, wrong token refused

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

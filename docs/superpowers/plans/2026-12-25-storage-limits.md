# Storage limits Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A stranger can't fill the free storage by making lots of sync or live link rooms.

**Architecture:** Caps live in `RoomLimits` and are enforced in `handleLive`. The ceiling is checked inside the store's `put`, in the same atomic step as the write. Picture bytes get a site-wide total beside the per-room count.

**Tech Stack:** TypeScript, Redis (Lua), `node:test`.

**Spec:** `docs/design.md` (Milestone 6, "Limits and risks"); Tyler approved the fix on 2026-12-25.

## Global Constraints

- New rooms: 5 per address per day, counted apart for sync and live.
- Ceiling: 6 sync rooms, 20 live rooms (lowered after review so full-size rooms fit a 30 MB Redis).
- Site-wide synced pictures: 900 MB (the free Blob store is 1 GB).
- Existing rooms keep reading and writing when a limit is reached.
- No creation caps with `LIVE_STORE=memory` (browser tests make many rooms).
- No new dependency.

## Review Focus

- A link stopped elsewhere must still answer 410, not "full".
- Stopped and expired rooms must free their place.
- Stopping sync must give its picture bytes back to the total.

---

### Task 1: Room caps

**Files:** `src/lib/liveServer.ts`, both `route.ts` files, `tests/liveServer.test.ts`

**Interfaces:** `RoomLimits.maxRooms?: number`, `RoomLimits.newPerDay?: number`; `LiveStore.put(..., ttlSeconds, maxRooms?)` may return `reason: "full"`; `LiveStore.hitDay(address): Promise<number>`; `limitsFor(env, limits): RoomLimits` drops both caps for the memory store.

- [ ] Failing tests: sixth new room from one address is 429, existing room still writable, next day allowed; 11th sync room is 507, delete or expiry frees a place, ended room still 410.
- [ ] Implement; `npm test`; commit.

### Task 2: Picture total

**Files:** `src/lib/pictures.ts` (`MAX_TOTAL_PICTURE_BYTES`), `src/lib/pictureServer.ts`, `tests/pictureServer.test.ts`

- [ ] Failing tests: upload past the total is 507 and counts nothing; stopping sync returns the bytes.
- [ ] Implement; `npm test`; commit.

### Task 3: Docs

- [ ] README (Journal sync), design.md (limits and decision log), roadmap.

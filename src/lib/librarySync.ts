// Keeps the journal library in step with its sync room: read everything here, fetch the shared copy,
// three-way merge, write what changed locally and send what changed remotely.
// Runs every few seconds while the page is visible, and soon after each local change.
// Works in Node too (no `document` or `navigator` assumed), so tests can drive it with a fake server.

import { decryptLibrary, encryptLibrary, syncKeys, type LiveKeys } from "./live.ts";
import { emptyLibrary, type LibraryDoc } from "./library.ts";
import { mergeLibrary } from "./libraryMerge.ts";
import { applyLibrary, readLibrary } from "./libraryStore.ts";
import { flushEditors, onLocalChange, syncStateChanged } from "./libraryEvents.ts";
import { clearSyncState, getSyncState, saveSyncState, type SyncState } from "./syncState.ts";

export const POLL_MS = 5000;
const EDIT_DELAY_MS = 600;
/** How soon to try again when an open editor blocked applying. */
const BLOCKED_RETRY_MS = 500;
const MAX_ATTEMPTS = 4;

export type LibrarySyncStatus =
  | { kind: "syncing" }
  | { kind: "synced"; at: number }
  | { kind: "offline"; message: string }
  /** Sync was stopped (here or elsewhere). */
  | { kind: "ended"; message: string };

export class LibrarySyncEndedError extends Error {}

/** The local side of a cycle, so tests can stand in for the real database. */
export type LibraryPort = {
  flush: () => Promise<void>;
  read: () => Promise<LibraryDoc>;
  /** `applied: false` means an open editor has unsaved changes to an affected journal. */
  apply: (merged: LibraryDoc) => Promise<{ applied: boolean }>;
};
export type StatePort = { get: () => Promise<SyncState | null>; save: (s: SyncState) => Promise<void> };

export const dbPort: LibraryPort = { flush: flushEditors, read: readLibrary, apply: applyLibrary };
export const dbState: StatePort = { get: getSyncState, save: saveSyncState };

export type SyncDeps = { keys: LiveKeys; fetch?: typeof fetch; port?: LibraryPort; state?: StatePort };

export type SyncOutcome =
  /** Local and shared copies now agree. */
  | { kind: "synced" }
  /** An editor has unsaved changes; try again soon. */
  | { kind: "blocked" }
  /** Other devices kept writing first; try again soon. */
  | { kind: "busy" };

const url = (keys: LiveKeys) => `/api/sync/${keys.room}`;

// JSON.stringify depends on key order, so sort keys before comparing.
const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));
const same = (a: unknown, b: unknown) => canon(a) === canon(b);

const explain = async (res: Response) => ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `server said ${res.status}`;

/**
 * One sync cycle. Resolves with what happened; throws `LibrarySyncEndedError` if the room was stopped,
 * and any other error for "couldn't sync now" (network down, server refused) with a message fit to show.
 */
export async function syncLibraryOnce(deps: SyncDeps): Promise<SyncOutcome> {
  const { keys } = deps;
  const doFetch = deps.fetch ?? globalThis.fetch.bind(globalThis);
  const port = deps.port ?? dbPort;
  const store = deps.state ?? dbState;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const saved = (await store.get()) ?? { key: keys.key, version: 0, base: null };
    // Save open editors first, so what we read is what the person sees.
    await port.flush();
    const local = await port.read();

    const res = await doFetch(saved.version ? `${url(keys)}?v=${saved.version}` : url(keys), { cache: "no-store" });
    let remote: LibraryDoc | null = saved.base;
    let version = saved.version;
    if (res.status !== 304) {
      if (!res.ok) throw new Error(await explain(res));
      const body = (await res.json()) as { version: number; blob?: string };
      if (!body.blob) {
        // Not there yet is expected for the very first send; after that it means someone stopped it.
        if (saved.version > 0) throw new LibrarySyncEndedError("Sync for these journals has been stopped.");
        remote = null;
        version = 0;
      } else {
        remote = decryptLibrary(body.blob, keys);
        version = body.version;
      }
    }

    const merged = mergeLibrary(saved.base, local, remote ?? emptyLibrary());

    if (!same(merged, local)) {
      // Something changed here while we were talking to the server: merge again rather than overwrite it.
      if (!same(await port.read(), local)) continue;
      if (!(await port.apply(merged)).applied) return { kind: "blocked" };
    }

    if (remote && same(merged, remote)) {
      await store.save({ key: keys.key, version, base: merged });
      return { kind: "synced" };
    }

    const put = await doFetch(url(keys), {
      method: "PUT",
      headers: { authorization: `Bearer ${keys.writeToken}`, "content-type": "application/json" },
      body: JSON.stringify({ blob: encryptLibrary(merged, keys), baseVersion: version }),
    });
    if (put.ok) {
      const { version: v } = (await put.json()) as { version: number };
      await store.save({ key: keys.key, version: v, base: merged });
      return { kind: "synced" };
    }
    if (put.status === 410) throw new LibrarySyncEndedError("Sync for these journals has been stopped.");
    // Someone else got in first: fetch their version and merge again.
    if (put.status === 409) continue;
    throw new Error(await explain(put));
  }
  return { kind: "busy" };
}

export type LibrarySyncOptions = Partial<Pick<SyncDeps, "fetch" | "port" | "state">> & { pollMs?: number };

const hidden = () => typeof document !== "undefined" && document.hidden;
const online = () => (typeof navigator === "undefined" ? true : navigator.onLine);

export class LibrarySync {
  private keys: LiveKeys;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private stopped = false;
  private pollMs: number;
  private off: () => void;
  private onStatus: (status: LibrarySyncStatus) => void;
  private opts: LibrarySyncOptions;

  // No parameter properties: Node's type stripping (used by the tests) doesn't support them.
  constructor(key: string, onStatus: (status: LibrarySyncStatus) => void, opts: LibrarySyncOptions = {}) {
    this.onStatus = onStatus;
    this.opts = opts;
    this.keys = syncKeys(key);
    // The browser tests poll faster.
    this.pollMs = opts.pollMs ?? (Number(globalThis.localStorage?.getItem("stemNotes.livePollMs")) || POLL_MS);
    this.off = onLocalChange(() => this.nudge());
    globalThis.document?.addEventListener("visibilitychange", this.onVisible);
    globalThis.window?.addEventListener("online", this.onOnline);
    this.schedule(0);
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.off();
    globalThis.document?.removeEventListener("visibilitychange", this.onVisible);
    globalThis.window?.removeEventListener("online", this.onOnline);
  }

  /** Call after a local change. */
  nudge() {
    this.schedule(EDIT_DELAY_MS);
  }

  private onVisible = () => {
    if (!hidden()) this.schedule(0);
  };
  private onOnline = () => this.schedule(0);

  private schedule(ms: number) {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), ms);
  }

  private async run() {
    if (this.running) {
      this.again = true;
      return;
    }
    let next = this.pollMs;
    this.running = (async () => {
      try {
        next = await this.syncOnce();
      } finally {
        this.running = null;
      }
    })();
    await this.running;
    if (this.stopped) return;
    if (this.again) {
      this.again = false;
      this.schedule(0);
    } else if (!hidden()) this.schedule(next);
  }

  /** Returns how long to wait before the next cycle. */
  private async syncOnce(): Promise<number> {
    this.onStatus({ kind: "syncing" });
    try {
      const out = await syncLibraryOnce({ keys: this.keys, ...this.opts });
      if (this.stopped) return this.pollMs;
      if (out.kind === "synced") {
        this.onStatus({ kind: "synced", at: Date.now() });
        return this.pollMs;
      }
      this.onStatus({ kind: out.kind === "busy" ? "offline" : "syncing", ...(out.kind === "busy" ? { message: "Busy, retrying" } : {}) } as LibrarySyncStatus);
      return BLOCKED_RETRY_MS;
    } catch (e) {
      if (e instanceof LibrarySyncEndedError) {
        this.stop();
        this.onStatus({ kind: "ended", message: e.message });
        return this.pollMs;
      }
      // A failed fetch is a TypeError; anything else is the server explaining itself.
      const message = !(e instanceof TypeError) && e instanceof Error ? e.message : online() ? "Can't reach the server, retrying" : "Offline, retrying";
      if (!this.stopped) this.onStatus({ kind: "offline", message });
      return this.pollMs;
    }
  }
}

/** Turn sync on with this key. Keeps progress if it's already on with the same key. */
export async function startLibrarySync(key: string): Promise<void> {
  const have = await getSyncState();
  if (!have || have.key !== key) await saveSyncState({ key, version: 0, base: null });
  syncStateChanged();
}

/** Turn sync off here, then (best effort) delete the room so other devices see it ended. */
export async function stopLibrarySync(fetchFn: typeof fetch = globalThis.fetch.bind(globalThis)): Promise<void> {
  const have = await getSyncState();
  await clearSyncState();
  syncStateChanged();
  if (!have) return;
  const keys = syncKeys(have.key);
  await fetchFn(url(keys), { method: "DELETE", headers: { authorization: `Bearer ${keys.writeToken}` } }).catch(() => undefined);
}

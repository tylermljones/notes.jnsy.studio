// Keeps one session in step with its live link: fetch the shared copy, merge, send our changes.
// Runs every few seconds while the page is visible, and soon after each local edit.

import { decryptNotes, encryptNotes, liveKeys, syncSession, type LiveKeys, type LiveState } from "./live.ts";
import type { NotesFile } from "./exchange.ts";
import type { Note, Project } from "./db.ts";

export const POLL_MS = 5000;
const EDIT_DELAY_MS = 600;

export type LiveStatus =
  | { kind: "syncing" }
  | { kind: "synced"; at: number }
  | { kind: "offline"; message: string }
  /** The link was stopped (here or elsewhere) or expired. */
  | { kind: "ended"; message: string };

const url = (keys: LiveKeys) => `/api/live/${keys.room}`;

export class LiveEndedError extends Error {}

/** Fetch and unlock the shared copy, or null if it hasn't changed since `have`. */
export async function fetchLive(keys: LiveKeys, have?: number): Promise<{ version: number; file: NotesFile } | null> {
  const res = await fetch(have ? `${url(keys)}?v=${have}` : url(keys), { cache: "no-store" });
  if (res.status === 304) return null;
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? `server said ${res.status}`);
  const { version, blob } = (await res.json()) as { version: number; blob?: string };
  if (!blob) throw new LiveEndedError("This live link has ended, or never started.");
  return { version, file: decryptNotes(blob, keys) };
}

async function putLive(keys: LiveKeys, file: NotesFile, baseVersion: number) {
  return fetch(url(keys), {
    method: "PUT",
    headers: { authorization: `Bearer ${keys.writeToken}`, "content-type": "application/json" },
    body: JSON.stringify({ blob: encryptNotes(file, keys), baseVersion }),
  });
}

/** Stop sharing for everyone. False if the server copy couldn't be removed. */
export async function endLive(key: string): Promise<boolean> {
  const keys = liveKeys(key);
  const res = await fetch(url(keys), { method: "DELETE", headers: { authorization: `Bearer ${keys.writeToken}` } }).catch(() => null);
  // 404: there was nothing stored.
  return !!res && (res.ok || res.status === 404);
}

type Callbacks = {
  /** The newest session (notes, stems, live state). */
  get: () => Pick<Project, "id" | "name" | "stems" | "notes" | "mix" | "live">;
  /** Notes changed elsewhere. `before` is what they were merged from, so edits made meanwhile can be kept. */
  onNotes: (before: Note[], after: Note[]) => void;
  onState: (live: LiveState) => void;
  onStatus: (status: LiveStatus) => void;
};

export class LiveSync {
  private keys: LiveKeys;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private stopped = false;
  private pollMs: number;

  constructor(
    key: string,
    private cb: Callbacks,
  ) {
    this.keys = liveKeys(key);
    // The browser tests poll faster.
    this.pollMs = Number(globalThis.localStorage?.getItem("stemNotes.livePollMs")) || POLL_MS;
    document.addEventListener("visibilitychange", this.onVisible);
    this.schedule(0);
  }

  stop() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    document.removeEventListener("visibilitychange", this.onVisible);
  }

  /** Call after a local edit. */
  nudge() {
    this.schedule(EDIT_DELAY_MS);
  }

  private onVisible = () => {
    if (!document.hidden) this.schedule(0);
  };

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
    this.running = (async () => {
      try {
        await this.syncOnce();
      } finally {
        this.running = null;
      }
    })();
    await this.running;
    if (this.stopped) return;
    if (this.again) {
      this.again = false;
      this.schedule(0);
    } else if (!document.hidden) this.schedule(this.pollMs);
  }

  private async syncOnce() {
    if (this.cb.get().live?.key !== this.keys.key) return;
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const live = this.cb.get().live!;
        let remote: NotesFile | null = live.base;
        let version = live.version;
        try {
          const got = await fetchLive(this.keys, live.version || undefined);
          if (got) ({ file: remote, version } = got);
        } catch (e) {
          // Not there yet is expected for the very first send.
          if (!(e instanceof LiveEndedError) || live.version > 0) throw e;
          remote = null;
          version = 0;
        }
        if (this.stopped) return;
        const session = this.cb.get();
        const r = syncSession(session, live.base, remote);
        if (r.localChanged) this.cb.onNotes(session.notes, r.notes);
        if (!r.remoteChanged) {
          this.cb.onState({ key: live.key, version, base: remote });
          this.cb.onStatus({ kind: "synced", at: Date.now() });
          return;
        }
        this.cb.onStatus({ kind: "syncing" });
        const res = await putLive(this.keys, r.doc, version);
        if (res.ok) {
          const { version: v } = (await res.json()) as { version: number };
          this.cb.onState({ key: live.key, version: v, base: r.doc });
          this.cb.onStatus({ kind: "synced", at: Date.now() });
          return;
        }
        if (res.status === 410) throw new LiveEndedError("This live link has ended.");
        if (res.status === 409) {
          // Someone else got in first: fetch their version and merge again.
          continue;
        }
        throw new Error((await res.json().catch(() => null))?.error ?? `server said ${res.status}`);
      }
      this.cb.onStatus({ kind: "offline", message: "Busy, retrying" });
    } catch (e) {
      if (e instanceof LiveEndedError) {
        this.stop();
        this.cb.onStatus({ kind: "ended", message: e.message });
      } else {
        // A failed fetch is a TypeError; anything else is the server explaining itself.
        const message = !(e instanceof TypeError) && e instanceof Error ? e.message : navigator.onLine ? "Can't reach the server, retrying" : "Offline, retrying";
        this.cb.onStatus({ kind: "offline", message });
      }
    }
  }
}

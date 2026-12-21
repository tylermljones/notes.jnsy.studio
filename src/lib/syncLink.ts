// Small pure helpers for the sync menu and the "join sync" prompt, kept apart so Node tests can cover them.

import { syncLinkHash } from "./live.ts";

/** The private link for a key, on this page's address. */
export const syncLinkFor = (key: string, loc: { origin: string; pathname: string }) => loc.origin + loc.pathname + syncLinkHash(key);

/**
 * What opening a sync link should do here:
 * `same` = already syncing with this key, just clear the address;
 * `replace` = syncing with a different key, so joining swaps it;
 * `join` = sync is off.
 */
export const joinKind = (have: string | null | undefined, incoming: string): "join" | "same" | "replace" =>
  !have ? "join" : have === incoming ? "same" : "replace";

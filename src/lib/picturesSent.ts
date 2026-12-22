// Which pictures this device never needs to send again, kept across reloads.

const SENT_KEY = "stemNotes.picturesSent";

// What's already known, so storage isn't read for every picture every few seconds.
// It also covers blocked or full storage, which would otherwise mean re-sending.
const known = new Set<string>();

// Read fresh before writing, so two open tabs add to one list rather than overwriting each other's.
function stored(): string[] {
  try {
    return JSON.parse(localStorage.getItem(SENT_KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
}

export const sentPictures = {
  has(id: string): boolean {
    if (known.has(id)) return true;
    if (!stored().includes(id)) return false;
    known.add(id);
    return true;
  },
  add(id: string) {
    known.add(id);
    try {
      localStorage.setItem(SENT_KEY, JSON.stringify([...new Set([...stored(), id])]));
    } catch {
      // Remembered until the page closes.
    }
  },
  /** For when the server's copies may be gone. */
  clear() {
    known.clear();
    try {
      localStorage.removeItem(SENT_KEY);
    } catch {
      // Nothing to forget if storage is blocked.
    }
  },
};

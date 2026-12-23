import { DEMO_FILES, DEMO_ID, demoJournal } from "./demo";
import { STAGES } from "./journal";
import { loadJournal, putFile, saveNewJournal } from "./journalDb";

/** Add the example to this browser unless it's already here, so a visitor's edits to it are kept. */
export async function seedDemo(): Promise<void> {
  if (await loadJournal(DEMO_ID)) return;
  const journal = demoJournal();
  await Promise.all(
    Object.entries(DEMO_FILES).map(async ([slot, url]) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Couldn't load ${url}`);
      await putFile(DEMO_ID, slot, await res.blob());
    }),
  );
  await saveNewJournal(journal);
  try {
    // Journals start folded; an example that looks empty defeats the point.
    localStorage.setItem(`open-stages:${DEMO_ID}`, JSON.stringify(STAGES.map((s) => s.id)));
  } catch {
    // Blocked storage just means the sections start folded.
  }
}

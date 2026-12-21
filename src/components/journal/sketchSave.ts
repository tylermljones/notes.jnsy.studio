import { newLayer, sketchSlot } from "@/lib/journal";
import { putFile, deleteFile, StorageFullError } from "@/lib/journalDb";
import { addLayerToSketch, nextLayerName } from "@/lib/sketchCard";
import type { TakeResult } from "@/lib/sketchPlayer";
import { encodeWav } from "@/lib/wav";
import type { UpdateJournal } from "./useJournal";

/**
 * Save a finished take as a new layer. Module level on purpose: it must still work after the card
 * has gone from the screen (a take cut short by leaving the page), so it holds no component state.
 *
 * The audio is written first and the layer added second, so a layer never points at a missing file.
 * `update` is useJournal's: it keeps working after the view unmounts (it saves on its own timer and
 * merges with what is stored), which is why this never writes the journal directly.
 * Returns an error message to show, or null when saved.
 */
export async function saveTake(p: { journalId: string; sketchId: string; take: TakeResult; update: UpdateJournal }): Promise<string | null> {
  const { journalId, sketchId, take, update } = p;
  // Stopped during the count-in: nothing was sung, and that is not an error.
  if (!take.captured) return null;
  // A press-and-release with no sound isn't worth a layer (and a click-off loop of 0 seconds is unusable).
  if (take.samples.length < Math.round(take.sampleRate * 0.1)) return "That take was too short to keep.";
  const layer = newLayer("");
  const slot = sketchSlot(sketchId, layer.id);
  try {
    await putFile(journalId, slot, encodeWav(take.samples, take.sampleRate));
  } catch (e) {
    return e instanceof StorageFullError ? e.message : "Couldn't save the recording.";
  }
  let added = false;
  update((j) => {
    const sketch = j.sketches?.find((s) => s.id === sketchId);
    if (!sketch) return j;
    added = true;
    return addLayerToSketch(j, sketchId, { ...layer, name: nextLayerName(sketch, !take.complete) }, take.seconds);
  });
  if (!added) await deleteFile(journalId, slot).catch(() => {}); // the sketch was deleted while recording
  return null;
}

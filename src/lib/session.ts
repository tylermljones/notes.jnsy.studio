import { loadProject, type Project } from "./db";
import { matchGainDb } from "./dsp";
import type { Engine } from "./engine";
import { openReference, openStems, type ImportProgress } from "./importStems";

/**
 * Load a saved audio session into the engine: decode its stems, and its reference if it has one.
 * Throws Error("missing") when the session or its audio is gone (the browser can clear storage).
 */
export async function openAudioSession(
  id: string,
  engine: Engine,
  opts: { signal: AbortSignal; onProgress?: (p: ImportProgress, projectName: string) => void },
): Promise<Project> {
  const found = await loadProject(id);
  if (!found) throw new Error("missing");
  const { project, audio } = found;
  const buffers = await openStems(project, audio, {
    engine,
    signal: opts.signal,
    onProgress: (p) => opts.onProgress?.(p, project.name),
  });
  engine.load(project.stems.map((s) => ({ ...s, buffer: buffers.get(s.id)! })));
  // A missing or unreadable reference shouldn't stop the session opening.
  const ref = project.reference;
  const refBuffer = await openReference(project, audio, engine).catch(() => null);
  if (ref && refBuffer) engine.setReference(refBuffer, matchGainDb(project.mix.integrated, ref.integrated));
  return project;
}

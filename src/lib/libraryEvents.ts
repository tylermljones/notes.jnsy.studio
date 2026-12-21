// A tiny event hub between the journal writers, the sync loop and the screens.
// No browser APIs (no `window`), so it runs in Node tests and on the server build alike.

type Handler<A extends unknown[] = []> = (...args: A) => void;

const changeHandlers = new Set<Handler>();
const appliedHandlers = new Set<Handler<[string[], boolean]>>();
const stateHandlers = new Set<Handler>();

// A throwing listener must not stop a save or the other listeners.
const run = <A extends unknown[]>(set: Set<Handler<A>>, ...args: A) => {
  for (const fn of [...set]) {
    try {
      fn(...args);
    } catch {
      /* ignore */
    }
  }
};

const subscribe = <A extends unknown[]>(set: Set<Handler<A>>, fn: Handler<A>) => {
  set.add(fn);
  return () => void set.delete(fn);
};

/** Something the person did changed the local library. Called after every journal and group write. */
export const localChanged = () => run(changeHandlers);
export const onLocalChange = (fn: Handler) => subscribe(changeHandlers, fn);

/** Sync wrote other devices' changes into this one: which journals changed or went, and whether groups did. */
export const remoteApplied = (ids: string[], groups: boolean) => run(appliedHandlers, ids, groups);
export const onRemoteApplied = (fn: Handler<[string[], boolean]>) => subscribe(appliedHandlers, fn);

/** The sync record was written or cleared (sync turned on or off). */
export const syncStateChanged = () => run(stateHandlers);
export const onSyncStateChange = (fn: Handler) => subscribe(stateHandlers, fn);

export type EditorHandle = {
  /** True while the editor holds changes it hasn't saved yet. */
  isDirty: () => boolean;
  /** Save what it holds now. */
  flush: () => Promise<void>;
};

const editors = new Map<string, Set<EditorHandle>>();

/** An open editor registers so sync can flush it before reading and refuse to apply over an unsaved edit. */
export function registerEditor(id: string, handle: EditorHandle): () => void {
  let set = editors.get(id);
  if (!set) editors.set(id, (set = new Set()));
  set.add(handle);
  return () => {
    set.delete(handle);
    if (!set.size) editors.delete(id);
  };
}

export const flushEditors = async () => {
  await Promise.all([...editors.values()].flatMap((set) => [...set].map((h) => h.flush())));
};

export const isEditorDirty = (id: string) => [...(editors.get(id) ?? [])].some((h) => h.isDirty());

import { isAudioFileName } from "./stems";

export type Gathered = { files: File[]; folderName: string | null };

const skipName = (name: string) => name.startsWith(".") || name === "__MACOSX";

/**
 * Collect audio files from a drop. Folders are walked recursively.
 * Call synchronously from the drop handler: DataTransfer items stop working once the event returns.
 */
export function gatherDropped(dt: DataTransfer): Promise<Gathered> {
  const entries = [...dt.items]
    .map((it) => (it.kind === "file" ? it.webkitGetAsEntry() : null))
    .filter((e): e is FileSystemEntry => !!e);
  // Fallback for browsers without entries: plain files only.
  if (!entries.length) return Promise.resolve({ files: [...dt.files].filter((f) => isAudioFileName(f.name)), folderName: null });
  return (async () => {
    const files: File[] = [];
    for (const e of entries) await walk(e, files);
    const dirs = entries.filter((e) => e.isDirectory);
    return { files, folderName: dirs.length === 1 ? dirs[0].name : null };
  })();
}

/** Files from `<input multiple>` or `<input webkitdirectory>`. */
export function gatherPicked(list: FileList): Gathered {
  const all = [...list];
  const files = all.filter((f) => isAudioFileName(f.name) && !(f.webkitRelativePath || "").split("/").some(skipName));
  const top = all[0]?.webkitRelativePath?.split("/")[0];
  return { files, folderName: top || null };
}

async function walk(entry: FileSystemEntry, out: File[]) {
  if (skipName(entry.name)) return;
  if (entry.isFile) {
    if (!isAudioFileName(entry.name)) return;
    out.push(await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej)));
  } else if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // readEntries returns results in batches until it returns an empty one.
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) break;
      for (const e of batch) await walk(e, out);
    }
  }
}

/** Save a blob as a download. The link goes into the page first because some browsers ignore a click on a detached link. */
export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  // Long enough for a big file to start saving before the address is let go.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

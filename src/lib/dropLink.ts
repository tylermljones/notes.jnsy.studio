const webAddress = (s: string) => (/^https?:\/\/\S+$/i.test(s) && URL.canParse(s) ? s : null);

/** The web address in something dragged onto the page, or null (a file from the computer, ordinary text). */
export function droppedLink(data: { getData: (type: string) => string }): string | null {
  // A uri-list can hold several addresses, with # comment lines.
  const listed = data.getData("text/uri-list").split(/\r?\n/).find((line) => line && !line.startsWith("#"));
  return webAddress((listed ?? "").trim()) ?? webAddress(data.getData("text/plain").trim());
}

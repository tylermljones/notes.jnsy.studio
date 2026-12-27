// A stored file's temporary address runs with this site's rights if someone opens it in a new tab, so a web page
// or an SVG with a script (from an imported backup, say) could read every journal. Only ordinary media keeps
// its type; anything else is handed out as plain bytes, which the browser downloads instead of running.

const MEDIA = /^(image\/(png|jpeg|gif|webp|avif|bmp|x-icon|tiff|heic|heif)|(video|audio)\/[\w.-]+|application\/pdf)$/i;

export async function addressFor(blob: Blob): Promise<string> {
  const type = blob.type.split(";")[0].trim();
  // An SVG still has to show as a picture. A data: address belongs to no site, so it can't reach ours.
  if (type.toLowerCase() === "image/svg+xml") {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return `data:image/svg+xml;base64,${btoa(bin)}`;
  }
  return URL.createObjectURL(!type || MEDIA.test(type) ? blob : new Blob([blob], { type: "application/octet-stream" }));
}

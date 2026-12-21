import { createHash } from "node:crypto";

// Always cached, whatever the build produced. The recorder worklet is a hand-written file in public/,
// not part of the Next build, so it has to be listed here or recording fails offline.
const FIXED = ["/", "/manifest.webmanifest", "/icon.svg", "/sketch-recorder.worklet.js"];

export function buildServiceWorker({ template, buildId, files }) {
  const sorted = [...files].sort();
  const precache = [...FIXED, ...sorted];
  // The version covers the build id and every file name, so any new build
  // gets its own cache and never overwrites the one the open page uses.
  const hash = createHash("sha256")
    .update(buildId + "\n" + sorted.join("\n"))
    .digest("hex")
    .slice(0, 12);
  return template
    .replaceAll("__VERSION__", JSON.stringify("app-" + hash))
    .replaceAll("__PRECACHE__", JSON.stringify(precache));
}

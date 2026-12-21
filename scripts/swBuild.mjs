import { createHash } from "node:crypto";

// Always cached, whatever the build produced.
const FIXED = ["/", "/manifest.webmanifest", "/icon.svg"];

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

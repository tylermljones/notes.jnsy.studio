import { readFileSync, readdirSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { buildServiceWorker } from "./swBuild.mjs";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const staticDir = join(root, ".next", "static");
const idFile = join(root, ".next", "BUILD_ID");

if (!existsSync(staticDir) || !existsSync(idFile)) {
  console.error("make-sw: .next/static or .next/BUILD_ID is missing. Run `next build` first.");
  process.exit(1);
}

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}

const files = walk(staticDir)
  .filter((f) => !f.endsWith(".map"))
  .map((f) => "/_next/static/" + relative(staticDir, f).split(sep).join("/"));

const template = readFileSync(join(root, "scripts", "sw.template.js"), "utf8");
const buildId = readFileSync(idFile, "utf8").trim();
mkdirSync(join(root, "public"), { recursive: true });
writeFileSync(join(root, "public", "sw.js"), buildServiceWorker({ template, buildId, files }));
console.log(`make-sw: wrote public/sw.js with ${files.length} static files`);
